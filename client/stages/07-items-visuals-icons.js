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

function buildAxeMesh(scale = 1) {
  const g = new THREE.Group();
  const S = scale;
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
    if (n.z > 0.5) return [88, 82, 77];      // camera-facing steel (bands are added in front)
    if (n.y > 0.3) return [104, 96, 89];     // thin lit top edge of the blade
    if (n.x < -0.3) return [180, 168, 155];  // cutting-edge thickness face
    if (n.y < -0.3) return [18, 20, 23];     // underside in shadow
    return [40, 41, 44];                     // poll side
  });
  add(new THREE.Mesh(bladePainted, basic({ vertexColors: true })), 0, hg);

  // ---- chunky poll block, a thick slice of the same outline ---------------
  const pollGeo = extrude(AXE_POLL, TP);
  const pollPainted = axePaintFlat(pollGeo, (n, m) => {
    if (n.z > 0.5) return [88, 82, 77];      // front steel (dark poll face is an overlay)
    if (n.y > 0.3) return [182, 163, 149];   // the lit top face of the poll
    if (n.x < -0.3) return [88, 82, 77];     // the hidden cut at x = 0.20
    if (n.y < -0.3) return [18, 20, 23];     // underside
    return [40, 41, 44];                     // right side of the poll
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
  ].map(([x, y]) => [x * S, y * S]), [183, 171, 158], 2, zBlade);
  band(-0.140, -0.030, [70, 66, 62], 2, zBlade);       // darker cheek facet
  band(0.217, 0.270, [150, 136, 123], 2, zPoll);        // bright ridge between cheek and poll
  band(0.270, 0.491, [40, 41, 44], 2, zPoll);           // dark poll face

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
function buildPickaxeMesh(scale = 1) {
  const g = new THREE.Group();
  const S = scale;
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
  add(new THREE.BoxGeometry(0.42 * S, 0.34 * S, 0.235 * S), [58, 68, 78], 4, 0, 0.12, 0);
  add(new THREE.BoxGeometry(0.24 * S, 0.38 * S, 0.26 * S), [104, 116, 126], 5, 0, 0.12, 0);
  // Two four-sided tapered pick blades sweeping down and out from the eye.
  for (const side of [-1, 1]) {
    const blade = new THREE.Mesh(new THREE.ConeGeometry(0.215 * S, 1.12 * S, 4), basic([66, 79, 91]));
    blade.userData.vmOrder = 3;
    blade.userData.vmDepthTest = true;
    blade.position.set(side * 0.54 * S, 0.06 * S, 0);
    blade.rotation.z = -side * 1.75;
    g.add(blade);
    // A paler sharpened facet along each point catches the eye at rest.
    const edge = new THREE.Mesh(new THREE.ConeGeometry(0.125 * S, 0.62 * S, 4), basic([156, 171, 181]));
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

// Slot icons are drawn once to a canvas and reused as CSS background images.
function makeAxeIconUrl() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.lineJoin = 'round';
  c.lineCap = 'round';
  // Handle: a diagonal stick from the bottom-left to the head at the top-right.
  c.beginPath();
  c.moveTo(22, 52);
  c.lineTo(42, 18);
  c.strokeStyle = '#5f4628';
  c.lineWidth = 10;
  c.stroke();
  c.strokeStyle = '#a0764c';
  c.lineWidth = 6;
  c.stroke();
  // Head: a wedge around the handle's top end; the cutting edge faces the
  // top-left, so the wide edge sits away from the grip and tapers into it.
  c.beginPath();
  c.moveTo(23.6, 17.7); // lower point of the cutting edge
  c.lineTo(32.8, 2.1);  // upper point of the cutting edge
  c.lineTo(45, 12.8);   // back corner, upper
  c.lineTo(39, 23.2);   // back corner, lower
  c.closePath();
  c.fillStyle = '#b8c0c8';
  c.strokeStyle = '#7c848c';
  c.lineWidth = 2;
  c.fill();
  c.stroke();
  // Bright bevel along the cutting edge.
  c.beginPath();
  c.moveTo(23.6, 17.7);
  c.lineTo(32.8, 2.1);
  c.strokeStyle = '#e8edf2';
  c.lineWidth = 2;
  c.stroke();
  return cv.toDataURL();
}
ITEMS.axe.iconUrl = makeAxeIconUrl();

// Wood: a cut log seen slightly from the side — bark body with a ringed end
// face, drawn in the same flat style as the axe icon.
function makeWoodIconUrl() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  // Bark body.
  c.beginPath();
  c.moveTo(18, 18);
  c.lineTo(50, 18);
  c.quadraticCurveTo(60, 32, 50, 46);
  c.lineTo(18, 46);
  c.quadraticCurveTo(12, 32, 18, 18);
  c.closePath();
  c.fillStyle = '#8a6240';
  c.fill();
  c.strokeStyle = '#5c3f26';
  c.lineWidth = 2;
  c.stroke();
  // Bark streaks along the body.
  c.strokeStyle = 'rgba(58,38,20,0.55)';
  c.lineWidth = 1.5;
  c.beginPath(); c.moveTo(24, 24); c.lineTo(46, 24); c.stroke();
  c.beginPath(); c.moveTo(22, 33); c.lineTo(50, 33); c.stroke();
  c.beginPath(); c.moveTo(26, 40); c.lineTo(44, 40); c.stroke();
  // Cut end face with growth rings.
  c.beginPath();
  c.ellipse(19, 32, 7, 14, 0, 0, Math.PI * 2);
  c.fillStyle = '#c9a066';
  c.fill();
  c.strokeStyle = '#7a5836';
  c.lineWidth = 2;
  c.stroke();
  c.strokeStyle = '#a3804e';
  c.lineWidth = 1.5;
  c.beginPath(); c.ellipse(19, 32, 4.5, 9, 0, 0, Math.PI * 2); c.stroke();
  c.beginPath(); c.ellipse(19, 32, 2, 4, 0, 0, Math.PI * 2); c.stroke();
  return cv.toDataURL();
}
ITEMS.wood.iconUrl = makeWoodIconUrl();

// Bow icon: a curved wooden bow with green string and a nocked arrow.
function makeBowIconUrl() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.lineCap = 'round';
  c.lineJoin = 'round';
  // Upper and lower curved limbs.
  c.strokeStyle = '#7a4528';
  c.lineWidth = 5;
  c.beginPath(); c.moveTo(44, 6); c.quadraticCurveTo(16, 10, 24, 32); c.quadraticCurveTo(16, 54, 44, 58); c.stroke();
  c.strokeStyle = '#b06a3c';
  c.lineWidth = 2;
  c.beginPath(); c.moveTo(43, 6); c.quadraticCurveTo(17, 11, 25, 32); c.quadraticCurveTo(17, 53, 43, 58); c.stroke();
  // Grip.
  c.strokeStyle = '#3a2419'; c.lineWidth = 6;
  c.beginPath(); c.moveTo(25, 25); c.lineTo(25, 39); c.stroke();
  // Green string, drawn back to the arrow nock.
  c.strokeStyle = '#61b56b'; c.lineWidth = 2;
  c.beginPath(); c.moveTo(44, 6); c.lineTo(31, 32); c.lineTo(44, 58); c.stroke();
  // Nocked arrow pointing left across the bow.
  c.strokeStyle = '#d7b070'; c.lineWidth = 2.5;
  c.beginPath(); c.moveTo(59, 32); c.lineTo(10, 32); c.stroke();
  c.beginPath(); c.moveTo(6, 32); c.lineTo(14, 27); c.lineTo(14, 37); c.closePath();
  c.fillStyle = '#b8c0c8'; c.fill();
  c.strokeStyle = '#c6533f'; c.lineWidth = 2.5;
  c.beginPath(); c.moveTo(59, 32); c.lineTo(52, 26); c.moveTo(59, 32); c.lineTo(52, 38); c.stroke();
  return cv.toDataURL();
}
ITEMS.bow.iconUrl = makeBowIconUrl();

// Arrow icon: diagonal fletched shaft with a steel broadhead.
function makeArrowIconUrl() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.strokeStyle = '#c99959'; c.lineWidth = 4;
  c.beginPath(); c.moveTo(12, 52); c.lineTo(48, 16); c.stroke();
  c.strokeStyle = '#f0d29a'; c.lineWidth = 1.4;
  c.beginPath(); c.moveTo(13, 50); c.lineTo(48, 16); c.stroke();
  // Broadhead.
  c.beginPath(); c.moveTo(54, 10); c.lineTo(38, 16); c.lineTo(48, 26); c.closePath();
  c.fillStyle = '#b8c0c8'; c.fill();
  c.strokeStyle = '#737d86'; c.lineWidth = 1.5; c.stroke();
  // Red and cream fletching feathers.
  c.fillStyle = '#c6533f';
  c.beginPath(); c.moveTo(11, 42); c.lineTo(22, 41); c.lineTo(17, 53); c.lineTo(8, 54); c.closePath(); c.fill();
  c.fillStyle = '#efe6cf';
  c.beginPath(); c.moveTo(22, 52); c.lineTo(23, 41); c.lineTo(11, 54); c.lineTo(12, 60); c.closePath(); c.fill();
  c.strokeStyle = '#552e20'; c.lineWidth = 3;
  c.beginPath(); c.moveTo(11, 53); c.lineTo(13, 50); c.stroke();
  return cv.toDataURL();
}
ITEMS.arrow.iconUrl = makeArrowIconUrl();

// Pickaxe icon: warm wooden haft with a curved dark-steel double head.
function makePickaxeIconUrl() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.lineCap = 'round'; c.lineJoin = 'round';
  c.strokeStyle = '#8f5e36'; c.lineWidth = 6;
  c.beginPath(); c.moveTo(22, 55); c.lineTo(39, 19); c.stroke();
  c.strokeStyle = '#c08b56'; c.lineWidth = 2;
  c.beginPath(); c.moveTo(20.5, 52); c.lineTo(37.5, 19); c.stroke();
  c.strokeStyle = '#4d5863'; c.lineWidth = 8;
  c.beginPath(); c.moveTo(12, 28); c.quadraticCurveTo(29, 4, 52, 19); c.stroke();
  c.strokeStyle = '#aeb9c1'; c.lineWidth = 3;
  c.beginPath(); c.moveTo(14, 23); c.quadraticCurveTo(29, 3, 50, 14); c.stroke();
  c.fillStyle = '#34404a'; c.fillRect(34, 14, 8, 10);
  return cv.toDataURL();
}
ITEMS.pickaxe.iconUrl = makePickaxeIconUrl();

function makeResourceIconUrl(kind) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.lineJoin = 'round';
  const rock = (fill, stroke) => {
    c.beginPath();
    c.moveTo(10, 38); c.lineTo(18, 20); c.lineTo(33, 11); c.lineTo(51, 21);
    c.lineTo(55, 40); c.lineTo(42, 53); c.lineTo(21, 51); c.closePath();
    c.fillStyle = fill; c.fill(); c.strokeStyle = stroke; c.lineWidth = 2; c.stroke();
  };
  if (kind === 'stone') {
    rock('#9ba1a5', '#626a70');
    c.strokeStyle = 'rgba(230,235,238,0.55)'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(18, 20); c.lineTo(33, 11); c.lineTo(51, 21); c.lineTo(40, 28); c.closePath(); c.stroke();
  } else if (kind === 'metal_ore') {
    rock('#545d66', '#252c35');
    c.strokeStyle = '#10161d'; c.lineWidth = 4;
    c.beginPath(); c.moveTo(15, 30); c.lineTo(28, 25); c.lineTo(38, 32); c.lineTo(53, 29); c.stroke();
    c.strokeStyle = '#b9c6cf'; c.lineWidth = 1.4;
    c.beginPath(); c.moveTo(23, 20); c.lineTo(30, 18); c.moveTo(42, 40); c.lineTo(49, 37); c.stroke();
  } else if (kind === 'hq_metal_ore') {
    rock('#46515d', '#18212a');
    c.strokeStyle = '#d9ecf4'; c.lineWidth = 2.5;
    c.beginPath(); c.moveTo(18, 32); c.lineTo(30, 23); c.lineTo(38, 34); c.lineTo(50, 24); c.stroke();
    c.fillStyle = '#fff3a8';
    for (const [x, y] of [[26, 18], [43, 37], [18, 42]]) { c.beginPath(); c.arc(x, y, 2, 0, Math.PI * 2); c.fill(); }
  } else {
    rock('#878d91', '#565d63');
    c.strokeStyle = '#e8c62f'; c.lineWidth = 4;
    c.beginPath(); c.moveTo(14, 34); c.lineTo(27, 28); c.lineTo(36, 36); c.lineTo(52, 31); c.stroke();
    c.strokeStyle = '#fff17a'; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(15, 36); c.lineTo(27, 31); c.lineTo(36, 39); c.lineTo(50, 34); c.stroke();
  }
  return cv.toDataURL();
}
ITEMS.stone.iconUrl = makeResourceIconUrl('stone');
ITEMS.metal_ore.iconUrl = makeResourceIconUrl('metal_ore');
ITEMS.high_quality_metal_ore.iconUrl = makeResourceIconUrl('hq_metal_ore');
ITEMS.sulfur_ore.iconUrl = makeResourceIconUrl('sulfur_ore');

// Building-plan icon: a clipboard with a little isometric house on it.
function makeBuildPlanIconUrl() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.lineJoin = 'round';
  c.lineCap = 'round';
  // Clipboard board.
  c.beginPath();
  c.roundRect(14, 10, 36, 46, 4);
  c.fillStyle = '#b8945f';
  c.fill();
  c.strokeStyle = '#7a5c34';
  c.lineWidth = 2;
  c.stroke();
  // Clip at the top.
  c.beginPath();
  c.roundRect(25, 5, 14, 8, 2);
  c.fillStyle = '#8f8f8f';
  c.fill();
  // Isometric house: body + roof + door.
  c.beginPath();
  c.moveTo(24, 34); c.lineTo(38, 34); c.lineTo(38, 48); c.lineTo(24, 48); c.closePath();
  c.fillStyle = '#e8e2d2'; c.fill();
  c.strokeStyle = '#9a8a6a'; c.lineWidth = 1.5; c.stroke();
  c.beginPath();
  c.moveTo(21, 34); c.lineTo(31, 24); c.lineTo(41, 34); c.closePath();
  c.fillStyle = '#a85a3a'; c.fill();
  c.beginPath();
  c.rect(29, 41, 5, 7);
  c.fillStyle = '#6a4a2a'; c.fill();
  return cv.toDataURL();
}
ITEMS.build_plan.iconUrl = makeBuildPlanIconUrl();

// Door item icon: a warm wooden panelled door with dark braces and a brass knob.
function makeDoorIconUrl() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.lineJoin = 'round'; c.lineCap = 'round';
  c.fillStyle = '#4a2f1b';
  c.beginPath(); c.roundRect(12, 5, 40, 55, 3); c.fill();
  c.fillStyle = '#9a6438';
  c.beginPath(); c.roundRect(16, 8, 32, 49, 2); c.fill();
  c.strokeStyle = '#6f4424'; c.lineWidth = 1.5;
  for (const x of [24, 32, 40]) { c.beginPath(); c.moveTo(x, 8); c.lineTo(x, 57); c.stroke(); }
  c.fillStyle = '#7d512c';
  c.fillRect(16, 13, 32, 6); c.fillRect(16, 46, 32, 6);
  c.strokeStyle = '#5e3b20'; c.lineWidth = 3;
  c.beginPath(); c.moveTo(19, 46); c.lineTo(45, 17); c.stroke();
  c.fillStyle = '#343b44';
  c.fillRect(15, 20, 8, 3); c.fillRect(15, 42, 8, 3);
  c.beginPath(); c.arc(41, 32, 3.6, 0, Math.PI * 2);
  c.fillStyle = '#e7bd62'; c.fill();
  c.strokeStyle = '#7d5c22'; c.lineWidth = 1; c.stroke();
  return cv.toDataURL();
}
ITEMS.door.iconUrl = makeDoorIconUrl();

// Metal Door icon: riveted blue-steel plates with an iron handle.
function makeMetalDoorIconUrl() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const c = cv.getContext('2d'); c.lineJoin = 'round'; c.lineCap = 'round';
  c.fillStyle = '#2f3841'; c.beginPath(); c.roundRect(12, 5, 40, 55, 3); c.fill();
  const grad = c.createLinearGradient(16, 0, 48, 0);
  grad.addColorStop(0, '#5d6c78'); grad.addColorStop(.5, '#8c9ba8'); grad.addColorStop(1, '#4d5a64');
  c.fillStyle = grad; c.beginPath(); c.roundRect(16, 8, 32, 49, 2); c.fill();
  c.strokeStyle = '#2b343c'; c.lineWidth = 2; c.beginPath(); c.moveTo(32, 8); c.lineTo(32, 57); c.moveTo(16, 32); c.lineTo(48, 32); c.stroke();
  c.fillStyle = '#26303a';
  for (const [x, y] of [[20, 12], [44, 12], [20, 28], [44, 28], [20, 44], [44, 44], [20, 53], [44, 53]]) { c.beginPath(); c.arc(x, y, 2.1, 0, Math.PI * 2); c.fill(); }
  c.fillStyle = '#c9a24c'; c.fillRect(38, 30, 7, 4);
  return cv.toDataURL();
}
ITEMS.metal_door.iconUrl = makeMetalDoorIconUrl();

// Armored Door icon: dark high-quality steel with gold-trimmed panels.
function makeArmoredDoorIconUrl() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const c = cv.getContext('2d'); c.lineJoin = 'round'; c.lineCap = 'round';
  c.fillStyle = '#141b22'; c.beginPath(); c.roundRect(11, 4, 42, 56, 4); c.fill();
  const grad = c.createLinearGradient(15, 0, 49, 0);
  grad.addColorStop(0, '#263442'); grad.addColorStop(.45, '#4e6274'); grad.addColorStop(1, '#1e2a36');
  c.fillStyle = grad; c.beginPath(); c.roundRect(15, 8, 34, 49, 2); c.fill();
  c.strokeStyle = '#d8b45f'; c.lineWidth = 2;
  c.beginPath(); c.moveTo(19, 15); c.lineTo(45, 15); c.lineTo(45, 50); c.lineTo(19, 50); c.closePath(); c.stroke();
  c.fillStyle = '#16202a';
  c.beginPath(); c.moveTo(32, 18); c.lineTo(42, 32); c.lineTo(32, 46); c.lineTo(22, 32); c.closePath(); c.fill();
  c.strokeStyle = '#8fa3b5'; c.lineWidth = 1.4; c.stroke();
  c.fillStyle = '#e2bc64';
  for (const [x, y] of [[19, 12], [45, 12], [19, 53], [45, 53]]) { c.beginPath(); c.arc(x, y, 2.3, 0, Math.PI * 2); c.fill(); }
  c.fillStyle = '#d8b45f'; c.fillRect(39, 30, 6, 4);
  return cv.toDataURL();
}
ITEMS.armored_door.iconUrl = makeArmoredDoorIconUrl();

// Hammer icon: a wooden mallet angled across a pale board.
function makeHammerIconUrl() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const c = cv.getContext('2d'); c.lineJoin = 'round'; c.lineCap = 'round';
  c.strokeStyle = '#6a4529'; c.lineWidth = 9;
  c.beginPath(); c.moveTo(17, 55); c.lineTo(41, 18); c.stroke();
  c.strokeStyle = '#bd8348'; c.lineWidth = 5.5;
  c.beginPath(); c.moveTo(17, 55); c.lineTo(41, 18); c.stroke();
  c.fillStyle = '#5c3a1f'; c.beginPath(); c.roundRect(13, 49, 9, 10, 2); c.fill();
  c.save(); c.translate(42, 16); c.rotate(-0.98);
  c.fillStyle = '#4e3119'; c.beginPath(); c.roundRect(-16, -10, 32, 20, 3); c.fill();
  c.fillStyle = '#b07c46'; c.beginPath(); c.roundRect(-14, -8, 28, 16, 2); c.fill();
  c.fillStyle = '#8a5a30'; c.fillRect(-12, -8, 5, 16); c.fillRect(7, -8, 5, 16);
  c.fillStyle = '#3b4350'; c.fillRect(-3.5, -9, 7, 18);
  c.restore();
  return cv.toDataURL();
}
ITEMS.hammer.iconUrl = makeHammerIconUrl();

// Ladder icon: two warm wooden rails with pale rungs.
function makeLadderIconUrl() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.lineCap = 'round'; c.lineJoin = 'round';
  c.strokeStyle = '#5b351c'; c.lineWidth = 10;
  c.beginPath(); c.moveTo(18, 56); c.lineTo(26, 8); c.moveTo(46, 56); c.lineTo(38, 8); c.stroke();
  c.strokeStyle = '#bd8244'; c.lineWidth = 6;
  c.beginPath(); c.moveTo(18, 56); c.lineTo(26, 8); c.moveTo(46, 56); c.lineTo(38, 8); c.stroke();
  c.strokeStyle = '#e0b575'; c.lineWidth = 4;
  for (const [y, l, r] of [[47, 19, 45], [37, 21, 43], [27, 23, 41], [17, 25, 39]]) {
    c.beginPath(); c.moveTo(l, y); c.lineTo(r, y - 1); c.stroke();
  }
  c.fillStyle = '#3a3632';
  c.beginPath(); c.arc(18, 56, 3, 0, Math.PI * 2); c.arc(46, 56, 3, 0, Math.PI * 2); c.fill();
  return cv.toDataURL();
}
ITEMS.ladder.iconUrl = makeLadderIconUrl();

// Furnace icon: a little terracotta kiln with a glowing arched mouth.
function makeFurnaceIconUrl() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.lineJoin = 'round'; c.lineCap = 'round';
  const body = c.createLinearGradient(8, 0, 56, 0);
  body.addColorStop(0, '#8f4e35'); body.addColorStop(.42, '#d08a5e'); body.addColorStop(1, '#9a5438');
  c.fillStyle = body;
  c.beginPath();
  c.moveTo(12, 58); c.quadraticCurveTo(4, 36, 17, 23); c.quadraticCurveTo(22, 18, 22, 10);
  c.lineTo(42, 10); c.quadraticCurveTo(42, 18, 47, 23); c.quadraticCurveTo(60, 36, 52, 58);
  c.closePath(); c.fill();
  c.strokeStyle = '#5f2c1d'; c.lineWidth = 2; c.stroke();
  c.fillStyle = '#7d412c'; c.beginPath(); c.roundRect(19, 7, 26, 6, 2); c.fill();
  c.fillStyle = '#4a2218'; c.beginPath(); c.roundRect(24, 4, 16, 5, 1.5); c.fill();
  c.fillStyle = '#23100b'; c.beginPath(); c.moveTo(25, 55); c.lineTo(25, 42); c.arc(32, 42, 7, Math.PI, 0); c.lineTo(39, 55); c.closePath(); c.fill();
  c.fillStyle = '#ff9b32'; c.beginPath(); c.moveTo(32, 55); c.quadraticCurveTo(25, 49, 30, 43); c.quadraticCurveTo(34, 47, 32, 55); c.fill();
  c.fillStyle = '#ffe59a'; c.beginPath(); c.moveTo(32, 55); c.quadraticCurveTo(29, 51, 32, 47); c.quadraticCurveTo(35, 51, 32, 55); c.fill();
  c.strokeStyle = 'rgba(255,207,159,.43)'; c.lineWidth = 1.5;
  c.beginPath(); c.moveTo(20, 27); c.quadraticCurveTo(14, 38, 19, 52); c.stroke();
  return cv.toDataURL();
}
ITEMS.furnace.iconUrl = makeFurnaceIconUrl();

// Code lock icon: dark wall keypad board with a big green lamp on the left,
// red lamp on the right and a 3x4 numeric keypad underneath.
function makeCodeLockIconUrl() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.lineJoin = 'round'; c.lineCap = 'round';
  const board = c.createLinearGradient(8, 4, 56, 60);
  board.addColorStop(0, '#354d59'); board.addColorStop(.5, '#1e3039'); board.addColorStop(1, '#0d171d');
  c.fillStyle = '#071015'; c.beginPath(); c.roundRect(8, 4, 48, 56, 6); c.fill();
  c.strokeStyle = '#6f96a3'; c.lineWidth = 2; c.stroke();
  c.fillStyle = board; c.beginPath(); c.roundRect(11, 7, 42, 50, 4); c.fill();
  // Green (left) and red (right) circular lamps; green is lit initially.
  const lamp = (x, rgb) => {
    const g = c.createRadialGradient(x - 1.5, 13, 0.5, x, 14, 7);
    g.addColorStop(0, 'rgb(' + rgb.map((v) => Math.min(255, v + 80)).join(',') + ')');
    g.addColorStop(.45, 'rgb(' + rgb.join(',') + ')'); g.addColorStop(1, 'rgba(0,0,0,.45)');
    c.fillStyle = g; c.beginPath(); c.arc(x, 14, 6.4, 0, Math.PI * 2); c.fill();
    c.strokeStyle = 'rgba(5,12,16,.9)'; c.lineWidth = 1.3; c.stroke();
  };
  lamp(23, [67, 255, 134]);
  lamp(41, [255, 70, 65]);
  // Little keypad: 3 columns x 4 rows of raised grey keys with pale legends.
  c.fillStyle = '#0b1318'; c.beginPath(); c.roundRect(16, 22, 32, 30, 3); c.fill();
  const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];
  c.font = '700 7px ui-monospace, Consolas, monospace'; c.textAlign = 'center'; c.textBaseline = 'middle';
  for (let i = 0; i < 12; i++) {
    const col = i % 3, row = Math.floor(i / 3), x = 21 + col * 9.2, y = 26 + row * 7;
    c.fillStyle = '#526875'; c.beginPath(); c.roundRect(x - 3.8, y - 2.6, 7.6, 5.2, 1.4); c.fill();
    c.fillStyle = '#d9eff2'; c.fillText(digits[i], x, y + 0.4);
  }
  return cv.toDataURL();
}
ITEMS.code_lock.iconUrl = makeCodeLockIconUrl();

function makeRefinedIconUrl(kind) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.lineJoin = 'round'; c.lineCap = 'round';
  if (kind === 'metal' || kind === 'high_quality_metal') {
    const hq = kind === 'high_quality_metal';
    const g = c.createLinearGradient(6, 18, 56, 50);
    if (hq) { g.addColorStop(0, '#ffffff'); g.addColorStop(.35, '#c7efff'); g.addColorStop(.66, '#9ec9e6'); g.addColorStop(1, '#e7d9b4'); }
    else { g.addColorStop(0, '#d6dce1'); g.addColorStop(.42, '#919ba5'); g.addColorStop(1, '#5d6873'); }
    const ingot = (pts, fill) => { c.beginPath(); pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath(); c.fillStyle = fill; c.fill(); c.strokeStyle = hq ? '#f8fcff' : '#43505b'; c.lineWidth = 1.8; c.stroke(); };
    ingot([[17, 20], [41, 20], [49, 30], [25, 30]], hq ? '#eaf9ff' : '#c4ccd3');
    ingot([[11, 30], [25, 30], [49, 30], [55, 42], [39, 49], [17, 49], [7, 40]], g);
    ingot([[39, 49], [55, 42], [55, 48], [43, 53]], hq ? '#b1d8ee' : '#687581');
    ingot([[7, 40], [17, 49], [17, 54], [7, 47]], hq ? '#93c5e1' : '#4e5a65');
    c.strokeStyle = hq ? '#ffffff' : '#e9eef2'; c.lineWidth = hq ? 2.2 : 1.5;
    c.beginPath(); c.moveTo(16, 34); c.lineTo(39, 34); c.stroke();
    if (hq) { c.fillStyle = '#fff8c9'; for (const [x, y] of [[47, 24], [18, 40], [37, 45]]) { c.beginPath(); c.arc(x, y, 1.7, 0, Math.PI * 2); c.fill(); } }
  } else if (kind === 'sulfur') {
    const crystal = (pts, fill, stroke) => { c.beginPath(); pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath(); c.fillStyle = fill; c.fill(); c.strokeStyle = stroke; c.lineWidth = 1.8; c.stroke(); };
    crystal([[8, 46], [20, 37], [28, 50], [15, 56]], '#d7a618', '#8a6a0c');
    crystal([[20, 37], [29, 15], [40, 22], [33, 38], [28, 50]], '#ffe146', '#aa820c');
    crystal([[29, 15], [40, 22], [34, 32], [29, 25]], '#fff68f');
    crystal([[33, 38], [46, 31], [57, 42], [50, 54], [39, 52]], '#f3c927', '#9a740d');
    crystal([[46, 31], [54, 35], [57, 42], [49, 38]], '#fff27a');
    c.fillStyle = '#fffbd0'; c.beginPath(); c.arc(33, 25, 1.6, 0, Math.PI * 2); c.arc(24, 45, 1.4, 0, Math.PI * 2); c.fill();
  } else if (kind === 'charcoal') {
    const lump = (pts, fill, edge) => { c.beginPath(); pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath(); c.fillStyle = fill; c.fill(); c.strokeStyle = edge; c.lineWidth = 1.7; c.stroke(); };
    lump([[11, 27], [30, 12], [39, 19], [35, 35], [18, 41]], '#2a2a2d', '#606068');
    lump([[36, 34], [52, 26], [58, 39], [47, 52], [33, 48]], '#222226', '#525259');
    lump([[13, 40], [34, 35], [42, 46], [37, 56], [18, 56], [8, 48]], '#333338', '#6e6e76');
    c.strokeStyle = 'rgba(166,166,176,.55)'; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(18, 27); c.lineTo(30, 18); c.lineTo(34, 24); c.stroke();
    c.beginPath(); c.moveTo(40, 41); c.lineTo(52, 32); c.stroke();
    c.fillStyle = '#ff9b46'; c.beginPath(); c.arc(48, 47, 1.4, 0, Math.PI * 2); c.arc(27, 36, 1.1, 0, Math.PI * 2); c.fill();
  }
  return cv.toDataURL();
}
ITEMS.metal.iconUrl = makeRefinedIconUrl('metal');
ITEMS.high_quality_metal.iconUrl = makeRefinedIconUrl('high_quality_metal');
ITEMS.sulfur.iconUrl = makeRefinedIconUrl('sulfur');
ITEMS.charcoal.iconUrl = makeRefinedIconUrl('charcoal');

// Gunpowder (a crafted ammunition ingredient, no authored 3D model yet): a
// small heap of dark charcoal-black powder with sulfur-yellow crystals.
function makeGunpowderIconUrl() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const c = cv.getContext('2d');
  c.lineJoin = 'round'; c.lineCap = 'round';
  const mound = (pts, fill, stroke) => {
    c.beginPath(); pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath();
    c.fillStyle = fill; c.fill(); c.strokeStyle = stroke; c.lineWidth = 3; c.stroke();
  };
  mound([[11, 94], [26, 75], [39, 62], [54, 55], [67, 46], [83, 51], [96, 64], [108, 77], [119, 96], [104, 108], [76, 114], [46, 112], [24, 104]], '#30343a', '#16191d');
  mound([[27, 82], [44, 64], [60, 55], [73, 47], [86, 55], [76, 71], [61, 87], [41, 98]], '#4b5158', '#262a2f');
  mound([[65, 89], [83, 73], [99, 76], [112, 91], [103, 104], [81, 108], [61, 103]], '#393e45', '#1d2125');
  const grains = [];
  let seed = 0x9e3779b9; const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < 31; i++) {
    const t = rnd(), row = Math.floor(rnd() * 4);
    const x = 22 + t * 86, y = 67 + row * 9 + Math.sin(t * 3.1) * 12;
    const col = i % 5 === 0 ? '#e1bb45' : (i % 3 === 0 ? '#9ba4aa' : '#20242a');
    c.fillStyle = col; c.beginPath(); c.arc(x, y + (rnd() - .5) * 8, 1.2 + rnd() * 1.8, 0, Math.PI * 2); c.fill();
  }
  // A few loose grains around the heap edge.
  for (const [x, y, r, col] of [[17, 108, 2.3, '#25292e'], [111, 109, 2.1, '#d2b44c'], [125, 100, 1.7, '#25292e'], [8, 98, 1.5, '#aab2b7'], [67, 112, 1.8, '#c7a43e'], [93, 116, 2.2, '#25292e']]) { c.fillStyle = col; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); }
  return cv.toDataURL();
}
ITEMS.gunpowder.iconUrl = makeGunpowderIconUrl();

// Foraged hemp fibre: a folded bolt of coarse ivory cloth with woven threads
// and a darker selvedge. Cloth is a raw material, so it uses a drawn icon.
function makeClothIconUrl() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const c = cv.getContext('2d'); c.lineJoin = 'round'; c.lineCap = 'round';
  const fold = (pts, fill, edge) => {
    c.beginPath(); pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath();
    c.fillStyle = fill; c.fill(); c.strokeStyle = edge; c.lineWidth = 3; c.stroke();
  };
  fold([[15, 38], [91, 23], [116, 37], [39, 54]], '#d7c8a4', '#746347');
  fold([[39, 54], [116, 37], [113, 76], [42, 94]], '#eadcbd', '#806d4e');
  fold([[15, 38], [39, 54], [42, 94], [18, 77]], '#bca982', '#746347');
  fold([[17, 81], [42, 97], [107, 82], [118, 96], [49, 114], [19, 97]], '#d3c29e', '#746347');
  c.strokeStyle = 'rgba(125,103,68,.34)'; c.lineWidth = 1.3;
  for (let i = 0; i < 7; i++) {
    c.beginPath(); c.moveTo(43 + i * 9, 57 - i * 2); c.lineTo(47 + i * 9, 88 - i * 2); c.stroke();
  }
  c.strokeStyle = 'rgba(124,96,56,.44)'; c.lineWidth = 2;
  for (let i = 0; i < 4; i++) { c.beginPath(); c.moveTo(43, 62 + i * 8); c.lineTo(114 - i * 2, 46 + i * 7); c.stroke(); }
  c.fillStyle = 'rgba(255,250,225,.48)';
  c.beginPath(); c.moveTo(17, 40); c.lineTo(90, 25); c.lineTo(112, 36); c.lineTo(37, 51); c.closePath(); c.fill();
  return cv.toDataURL();
}
ITEMS.cloth.iconUrl = makeClothIconUrl();

// Firearm icons are genuine renders of the supplied GLBs on transparent
// backgrounds (generated with gun-studio.html). They are intentionally static
// assets rather than the procedural canvas sprites used by older items.
ITEMS.rifle.iconUrl = './icons/rifle.png';
ITEMS.uzi.iconUrl = './icons/uzi.png';
// Every item with an authored/in-game 3D model now uses a transparent rendered
// screenshot of that exact model. dbg/render_item_icons.js writes the PNGs
// under icons/ and item-icons.js (the PNG data URLs keep the existing
// data:image/png slot contract and load synchronously before the first frame).
// Items without a model (ammunition, metal/sulfur/charcoal) keep drawn icons.
const RENDERED_MODEL_ICON_IDS = ['axe', 'wood', 'build_plan', 'bow', 'arrow', 'pickaxe',
  'door', 'ladder', 'furnace', 'chest', 'small_chest', 'code_lock', 'stone', 'metal_ore',
  'high_quality_metal_ore', 'sulfur_ore'];
for (const id of RENDERED_MODEL_ICON_IDS) {
  const renderedUrl = ITEM_RENDERED_ICON_URLS[id];
  if (renderedUrl) ITEMS[id].iconUrl = renderedUrl;
  ITEMS[id].iconModel = 'icons/' + id + '.png';
  ITEMS[id].iconKind = 'rendered-model';
}
// Ammunition has no world model yet; its inventory icons are drawn brass.
function makeBulletIconUrl(kind) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const c = cv.getContext('2d'); c.lineCap = 'round';
  const long = kind === 'rifle';
  const paint = (x, rot, full) => {
    c.save(); c.translate(x, 66); c.rotate(rot);
    const len = full ? 68 : 48, w = full ? 11 : 10;
    const brass = c.createLinearGradient(-w, 0, w, 0);
    brass.addColorStop(0, '#805322'); brass.addColorStop(.42, '#f4cd76'); brass.addColorStop(.62, '#bd8a42'); brass.addColorStop(1, '#694017');
    c.fillStyle = brass; c.beginPath(); c.roundRect(-w, -len / 2, w * 2, len * .73, 3); c.fill();
    c.fillStyle = '#c39149'; c.beginPath(); c.roundRect(-w * 1.12, len * .19, w * 2.24, len * .07, 2); c.fill();
    const copper = c.createLinearGradient(-w, 0, w, 0);
    copper.addColorStop(0, '#713723'); copper.addColorStop(.45, '#e79759'); copper.addColorStop(1, '#8a4424');
    c.fillStyle = copper; c.beginPath(); c.moveTo(-w * .94, -len * .2); c.quadraticCurveTo(-w * .88, -len * .36, 0, -len * .54);
    c.quadraticCurveTo(w * .88, -len * .36, w * .94, -len * .2); c.closePath(); c.fill();
    c.fillStyle = 'rgba(255,231,172,.32)'; c.fillRect(-w * .7, -len * .18, w * .48, len * .5);
    c.restore();
  };
  paint(46, long ? -.25 : -.22, true);
  paint(79, long ? .2 : .17, false);
  return cv.toDataURL();
}
ITEMS.rifle_bullets.iconUrl = makeBulletIconUrl('rifle');
ITEMS['9mm_bullets'].iconUrl = makeBulletIconUrl('9mm');

// Bandage: cream gauze roll with wrapped ridges and a red medical cross.
function makeBandageIconUrl() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const c = cv.getContext('2d'); c.lineJoin = 'round'; c.lineCap = 'round';
  const roll = (x, y, rx, ry, rot, fill, stroke) => {
    c.save(); c.translate(x, y); c.rotate(rot); c.beginPath(); c.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    c.fillStyle = fill; c.fill(); c.strokeStyle = stroke; c.lineWidth = 3; c.stroke(); c.restore();
  };
  roll(52, 70, 38, 36, 0, '#d7ccb1', '#756a54');
  roll(82, 67, 36, 35, 0, '#f3ebd6', '#80735b');
  c.strokeStyle = '#c2b59a'; c.lineWidth = 3;
  for (let i = 0; i < 4; i++) { c.beginPath(); c.ellipse(82, 67, 29 - i * 6, 30 - i * 6, 0, -.9, 1.4); c.stroke(); }
  roll(82, 67, 13, 13, 0, '#a99c81', '#80735b');
  // Red cross badge sits on the front wrap of the roll.
  c.fillStyle = '#c83e3b'; c.beginPath(); c.roundRect(73, 23, 18, 51, 5); c.fill();
  c.beginPath(); c.roundRect(56, 39, 52, 18, 5); c.fill();
  c.strokeStyle = '#8c2928'; c.lineWidth = 2; c.strokeRoundRect?.(73, 23, 18, 51, 5);
  c.strokeStyle = 'rgba(255,255,255,.45)'; c.lineWidth = 3;
  c.beginPath(); c.moveTo(77, 29); c.lineTo(77, 67); c.stroke();
  return cv.toDataURL();
}
ITEMS.bandage.iconUrl = makeBandageIconUrl();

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
function makeC4IconUrl() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const c = cv.getContext('2d'); c.lineJoin = 'round'; c.lineCap = 'round';
  c.fillStyle = '#454e33'; c.beginPath(); c.roundRect(14, 38, 100, 62, 7); c.fill();
  for (let i = 0; i < 3; i++) {
    const x = 20 + i * 30;
    c.fillStyle = i % 2 ? '#687447' : '#5e6b40'; c.beginPath(); c.roundRect(x, 41, 27, 54, 4); c.fill();
    c.strokeStyle = '#333d29'; c.lineWidth = 3; c.stroke();
    c.fillStyle = 'rgba(220,224,160,.23)'; c.fillRect(x + 4, 46, 19, 5);
  }
  c.fillStyle = '#232822'; c.fillRect(43, 37, 12, 64); c.fillRect(79, 37, 12, 64);
  c.strokeStyle = '#121511'; c.lineWidth = 2; c.strokeRect(43, 37, 12, 64); c.strokeRect(79, 37, 12, 64);
  c.fillStyle = '#181d20'; c.beginPath(); c.roundRect(36, 53, 55, 40, 6); c.fill();
  c.fillStyle = '#ed4a3d'; c.beginPath(); c.roundRect(53, 64, 22, 27, 4); c.fill(); c.fillRect(62, 57, 4, 10); c.fill();
  c.fillStyle = '#ffb09c'; c.beginPath(); c.arc(64, 77, 3.5, 0, Math.PI * 2); c.fill();
  c.strokeStyle = '#a9322b'; c.lineWidth = 2.5; c.beginPath(); c.arc(64, 77, 8, .2, 4.4); c.stroke();
  c.strokeStyle = '#d6a54a'; c.lineWidth = 3;
  for (let i = 0; i < 3; i++) { c.beginPath(); c.moveTo(88, 52 + i * 5); c.quadraticCurveTo(112 + i * 2, 42 + i * 14, 96, 99 + i * 3); c.stroke(); }
  c.fillStyle = '#e6dfb8'; for (const [x,y] of [[45,51],[56,51],[45,57]]) { c.beginPath(); c.arc(x,y,1.8,0,Math.PI*2); c.fill(); }
  return cv.toDataURL();
}
ITEMS.c4.iconUrl = makeC4IconUrl();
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

function makeBerriesIconUrl() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const c = cv.getContext('2d'); c.lineJoin = 'round'; c.lineCap = 'round';
  c.fillStyle = '#417737'; c.beginPath(); c.ellipse(70, 28, 25, 12, -.35, 0, Math.PI * 2); c.fill();
  c.fillStyle = '#6aaa4f'; c.beginPath(); c.ellipse(54, 34, 19, 9, .5, 0, Math.PI * 2); c.fill();
  c.strokeStyle = '#5b482b'; c.lineWidth = 5; c.beginPath(); c.moveTo(65, 42); c.quadraticCurveTo(59, 24, 48, 17); c.stroke();
  const berry = (x, y, r, hi, shade) => {
    const g = c.createRadialGradient(x - r * .35, y - r * .38, r * .08, x, y, r);
    g.addColorStop(0, hi); g.addColorStop(.5, '#bd3046'); g.addColorStop(1, shade);
    c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
    c.strokeStyle = '#641b2a'; c.lineWidth = 2.5; c.stroke();
    c.fillStyle = 'rgba(255,238,224,.65)'; c.beginPath(); c.ellipse(x - r * .34, y - r * .4, r * .17, r * .1, -.6, 0, Math.PI * 2); c.fill();
  };
  berry(44, 61, 23, '#ff8b86', '#8d1e34'); berry(80, 55, 22, '#ff8b86', '#8d1e34');
  berry(61, 82, 25, '#ff918b', '#861a30'); berry(96, 88, 17, '#ff8b86', '#8d1e34');
  return cv.toDataURL();
}
ITEMS.berries.iconUrl = makeBerriesIconUrl();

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
