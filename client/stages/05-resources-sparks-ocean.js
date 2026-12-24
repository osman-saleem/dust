'use strict';
// Dust client stage: Harvestable ore-node models/distribution, tool sparks, blood particles and ocean animation.
// Loaded in manifest order by client/boot.js as a classic script so stages share
// the same global lexical environment. See client/README.md before editing.
// ---------------- Harvestable rock nodes & tool sparks ----------------
// Stone, metal and sulfur share one lovingly lumpy low-poly boulder geometry.
// A rare high-quality metal node uses that exact same shape with a brighter
// crystalline ore texture and a polished-metal PBR response. Every kind is
// scattered with a fixed seed (reproducible across runs) on a jittered island-
// wide lattice, like the trees. High-quality metal stays the rare kind (~1 in
// 20), but it grows on that same island-wide field instead of at three chosen
// far-away points. Every kind therefore occurs throughout the map.
const { RESOURCE_NODE_HITS, RESOURCE_TYPES } = globalThis.DustRules;
const HIGH_QUALITY_RESOURCE_KIND = 'high_quality_metal';
// Eight-times denser harvestable nodes: half the lattice step (four times the
// cells) and a much higher eligible-cell acceptance, with the same jitter,
// kind shuffle bag, green-ground/slope checks and collider clearance.
const RESOURCE_LATTICE_SPACING = 60; // jittered world lattice, in metres
const RESOURCE_LATTICE_CHANCE = 0.90; // proportion of eligible lattice cells accepted
const resourceNodes = [];
const resourceNodeGeo = (() => {
  const g = new THREE.IcosahedronGeometry(0.82, 1);
  const pos = g.attributes.position;
  const vh = (x, y, z, s) => {
    const h = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719 + s * 61.7) * 43758.5453;
    return h - Math.floor(h);
  };
  for (let v = 0; v < pos.count; v++) {
    const x = Math.round(pos.getX(v) * 1000) / 1000;
    const y = Math.round(pos.getY(v) * 1000) / 1000;
    const z = Math.round(pos.getZ(v) * 1000) / 1000;
    const kx = 1 + (vh(x, y, z, 31) - 0.5) * 0.32;
    const ky = 1 + (vh(x + 0.5, y + 0.5, z + 0.5, 47) - 0.5) * 0.24;
    const kz = 1 + (vh(x - 0.5, y - 0.5, z - 0.5, 59) - 0.5) * 0.32;
    pos.setXYZ(v, pos.getX(v) * kx * 1.08, pos.getY(v) * ky * 0.94, pos.getZ(v) * kz * 0.96);
  }
  g.computeVertexNormals();
  return g;
})();

function makeResourceTexture(kind) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 256;
  const c = cv.getContext('2d');
  const rng = mulberry32(kind === 'stone' ? 901 : kind === 'metal' ? 902 :
    kind === 'sulfur' ? 903 : 904);
  c.fillStyle = RESOURCE_TYPES[kind].color;
  c.fillRect(0, 0, 256, 256);
  // Mottled mineral base so no face reads as one flat colour.
  for (let i = 0; i < 150; i++) {
    const x = rng() * 256, y = rng() * 256, r = 3 + rng() * 13;
    c.beginPath();
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2 + rng() * 0.5;
      const rr = r * (0.55 + rng() * 0.6);
      if (k === 0) c.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      else c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    c.closePath();
    if (kind === 'stone') c.fillStyle = rng() < 0.5 ? 'rgba(220,226,230,0.16)' : 'rgba(45,54,62,0.14)';
    else if (kind === 'metal') c.fillStyle = rng() < 0.5 ? 'rgba(150,168,185,0.13)' : 'rgba(8,12,18,0.20)';
    else if (kind === HIGH_QUALITY_RESOURCE_KIND) c.fillStyle = rng() < 0.5 ? 'rgba(245,252,255,0.22)' : 'rgba(25,48,70,0.18)';
    else c.fillStyle = rng() < 0.5 ? 'rgba(225,230,232,0.16)' : 'rgba(62,66,72,0.16)';
    c.fill();
  }
  const streaks = (count, outer, inner, hi) => {
    for (let s = 0; s < count; s++) {
      const y0 = (s + 0.4 + rng() * 0.3) * (256 / count);
      const pts = [];
      for (let x = -16; x <= 272; x += 16) {
        pts.push([x, y0 + Math.sin(x * 0.055 + s * 1.9) * (7 + rng() * 8) + (rng() - 0.5) * 8]);
      }
      const draw = (color, width, dy = 0) => {
        c.strokeStyle = color; c.lineWidth = width; c.lineJoin = 'bevel'; c.lineCap = 'round';
        c.beginPath();
        pts.forEach(([x, y], k) => { if (k === 0) c.moveTo(x, y + dy); else c.lineTo(x, y + dy); });
        c.stroke();
      };
      draw(outer, 10 + rng() * 9);
      draw(inner, 4 + rng() * 4, -1.5);
      draw(hi, 1.7 + rng() * 1.4, -4.5);
    }
  };
  if (kind === HIGH_QUALITY_RESOURCE_KIND) {
    // Silver/platinum ore: bright polished facets with icy-blue highlights,
    // dark seams between the crystals, and warm champagne reflections so it
    // reads as a precious metal rather than the darker ordinary metal node.
    const sheen = c.createLinearGradient(0, 0, 256, 256);
    sheen.addColorStop(0, 'rgba(255,250,226,0.30)');
    sheen.addColorStop(0.38, 'rgba(174,215,238,0.16)');
    sheen.addColorStop(0.66, 'rgba(67,109,148,0.18)');
    sheen.addColorStop(1, 'rgba(255,232,163,0.30)');
    c.fillStyle = sheen; c.fillRect(0, 0, 256, 256);
    // Overlapping angular crystal planes catch light in different directions.
    for (let i = 0; i < 48; i++) {
      const x = rng() * 256, y = rng() * 256, r = 10 + rng() * 30;
      c.beginPath();
      for (let k = 0; k < 5; k++) {
        const a = k * Math.PI * 0.4 + rng() * 0.35;
        const rr = r * (0.45 + rng() * 0.65);
        if (k === 0) c.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
        else c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      }
      c.closePath();
      c.fillStyle = ['rgba(240,249,255,0.21)', 'rgba(139,185,219,0.18)',
        'rgba(35,65,94,0.22)', 'rgba(255,230,164,0.18)'][Math.floor(rng() * 4)];
      c.fill();
      if (rng() < 0.42) { c.strokeStyle = 'rgba(240,248,255,0.34)'; c.lineWidth = 0.8; c.stroke(); }
    }
    // Bright metallic veins with a dark groove and a hot white specular edge.
    streaks(8, 'rgba(24,48,69,0.78)', 'rgba(160,213,241,0.94)', 'rgba(255,255,245,0.97)');
    for (let i = 0; i < 46; i++) {
      const x = rng() * 256, y = rng() * 256, r = 0.8 + rng() * 2.1;
      const g = c.createRadialGradient(x, y, 0, x, y, r * 2.6);
      g.addColorStop(0, 'rgba(255,255,248,1)'); g.addColorStop(0.32, 'rgba(191,235,255,0.9)');
      g.addColorStop(1, 'rgba(192,230,255,0)');
      c.fillStyle = g; c.beginPath(); c.arc(x, y, r * 2.6, 0, Math.PI * 2); c.fill();
    }
  } else if (kind === 'metal') {
    // Darker grey matrix, even darker shiny mineral streaks through it.
    streaks(7, 'rgba(7,11,17,0.92)', 'rgba(24,32,44,0.95)', 'rgba(154,188,216,0.78)');
    for (let i = 0; i < 24; i++) {
      c.fillStyle = 'rgba(214,231,244,0.8)';
      const x = rng() * 256, y = rng() * 256;
      c.beginPath(); c.arc(x, y, 1 + rng() * 1.4, 0, Math.PI * 2); c.fill();
    }
  } else if (kind === 'sulfur') {
    streaks(6, 'rgba(190,154,14,0.85)', 'rgba(246,217,47,0.98)', 'rgba(255,247,147,0.90)');
    for (let i = 0; i < 18; i++) {
      c.fillStyle = 'rgba(255,231,70,0.75)';
      const x = rng() * 256, y = rng() * 256;
      c.beginPath(); c.arc(x, y, 1.5 + rng() * 2.2, 0, Math.PI * 2); c.fill();
    }
  } else {
    // Plain stone: fine pale/dark granite flecks, no coloured streaks.
    for (let i = 0; i < 220; i++) {
      c.fillStyle = rng() < 0.5 ? 'rgba(230,235,238,0.35)' : 'rgba(42,50,58,0.35)';
      c.beginPath(); c.arc(rng() * 256, rng() * 256, 0.5 + rng() * 1.35, 0, Math.PI * 2); c.fill();
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

// Small procedural studio environment used only by the polished high-quality
// ore. Metals are mostly reflection (PBR metalness has almost no diffuse
// response), so a bright sky, warm sun and a few cool studio softboxes give
// the flat facets real silver highlights and let them glint as the player
// moves around the node. Nothing else in the scene uses this environment.
const polishedOreEnv = (() => {
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 256;
  const c = cv.getContext('2d');
  const sky = c.createLinearGradient(0, 0, 0, 256);
  sky.addColorStop(0, '#f8fdff'); sky.addColorStop(0.25, '#c7e7ff');
  sky.addColorStop(0.48, '#fff8e8'); sky.addColorStop(0.53, '#b7a88d');
  sky.addColorStop(0.72, '#4b596a'); sky.addColorStop(1, '#111a27');
  c.fillStyle = sky; c.fillRect(0, 0, 512, 256);
  const glow = (x, y, rx, ry, color) => {
    c.save(); c.translate(x, y); c.scale(rx, ry);
    const g = c.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, color); g.addColorStop(0.55, color); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.beginPath(); c.arc(0, 0, 1, 0, Math.PI * 2); c.fill(); c.restore();
  };
  glow(118, 62, 80, 52, 'rgba(255,252,224,1)');   // warm key softbox
  glow(320, 88, 105, 40, 'rgba(219,247,255,0.98)'); // cool strip light
  glow(424, 44, 56, 35, 'rgba(255,235,186,0.96)'); // amber rim light
  c.fillStyle = 'rgba(255,255,255,0.96)';
  c.beginPath(); c.roundRect(292, 76, 72, 15, 6); c.fill();
  c.fillStyle = 'rgba(205,241,255,0.95)';
  c.beginPath(); c.roundRect(230, 112, 100, 8, 4); c.fill();
  const tex = new THREE.CanvasTexture(cv);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  const pm = new THREE.PMREMGenerator(renderer);
  const env = pm.fromEquirectangular(tex).texture;
  tex.dispose(); pm.dispose();
  return env;
})();

const resourceMats = {};
for (const kind of Object.keys(RESOURCE_TYPES)) {
  const metal = kind === 'metal';
  const hq = kind === HIGH_QUALITY_RESOURCE_KIND;
  const mat = hq ? new THREE.MeshPhysicalMaterial({
    map: makeResourceTexture(kind), color: 0xffffff,
    // Polished ore: mostly metallic with a very smooth top coat. The faint
    // self-lit tint keeps the facets legible even in shade, while the strong
    // directional sun produces moving silver glints on the same node geometry.
    roughness: 0.13, metalness: 0.9,
    clearcoat: 1.0, clearcoatRoughness: 0.06,
    envMap: polishedOreEnv, envMapIntensity: 2.15, reflectivity: 1,
    emissive: new THREE.Color(0x304355), emissiveIntensity: 0.34, emissiveMap: null,
    flatShading: true,
  }) : new THREE.MeshStandardMaterial({
    map: makeResourceTexture(kind), color: 0xffffff,
    roughness: metal ? 0.28 : (kind === 'stone' ? 0.94 : 0.72),
    metalness: metal ? 0.42 : 0.03,
    flatShading: true,
  });
  if (hq) mat.emissiveMap = mat.map;
  capFog(mat);
  resourceMats[kind] = mat;
}
// The polished-metal look is a daylight response. Its bright studio
// environment, clear coat and emissive self-fill do not receive scene light,
// so leaving them active made high-quality ore glow like a lamp at midnight
// while every ordinary rock went dark. Interpolate those highlights out with
// worldNightAmount; at deep night the ore becomes a matte rock which responds
// only to the same moon/hemisphere lights as its neighbours. Keep the original
// daylight values exact so sunrise restores the full polished PBR material.
const HQ_ORE_DAY = Object.freeze({
  envMapIntensity: 2.15, emissiveIntensity: 0.34, roughness: 0.13,
  metalness: 0.9, clearcoat: 1.0, diffuse: 1.0,
});
const HQ_ORE_NIGHT = Object.freeze({
  envMapIntensity: 0, emissiveIntensity: 0, roughness: 0.86,
  metalness: 0.04, clearcoat: 0.0, diffuse: 0.30,
});
function applyResourceNightLighting() {
  const mat = resourceMats[HIGH_QUALITY_RESOURCE_KIND];
  if (!mat) return;
  const night = THREE.MathUtils.clamp(Number(worldNightAmount) || 0, 0, 1);
  mat.envMapIntensity = THREE.MathUtils.lerp(HQ_ORE_DAY.envMapIntensity, HQ_ORE_NIGHT.envMapIntensity, night);
  mat.emissiveIntensity = THREE.MathUtils.lerp(HQ_ORE_DAY.emissiveIntensity, HQ_ORE_NIGHT.emissiveIntensity, night);
  mat.roughness = THREE.MathUtils.lerp(HQ_ORE_DAY.roughness, HQ_ORE_NIGHT.roughness, night);
  mat.metalness = THREE.MathUtils.lerp(HQ_ORE_DAY.metalness, HQ_ORE_NIGHT.metalness, night);
  mat.clearcoat = THREE.MathUtils.lerp(HQ_ORE_DAY.clearcoat, HQ_ORE_NIGHT.clearcoat, night);
  const diffuse = THREE.MathUtils.lerp(HQ_ORE_DAY.diffuse, HQ_ORE_NIGHT.diffuse, night);
  mat.color.setScalar(diffuse);
}

function resourceSpotClear(x, z, r) {
  for (const c of nearbyColliders(x, z)) {
    const dx = x - c.x, dz = z - c.z;
    if (c.t === 0) {
      if (c.r > 0 && dx * dx + dz * dz < (c.r + r + 0.8) ** 2) return false;
    } else if (c.t === 3) {
      let br = 0;
      for (const lv of c.levels) for (const [vx, vz] of lv.poly) br = Math.max(br, Math.hypot(vx - c.x, vz - c.z));
      if (dx * dx + dz * dz < (br + r + 1.2) ** 2) return false;
    } else if (c.t === 4) {
      const lx = dx * c.cs - dz * c.sn, lz = dx * c.sn + dz * c.cs;
      if (Math.abs(lx) < c.hx + r + 1.0 && Math.abs(lz) < c.hz + r + 1.0) return false;
    } else if (c.t === 5) {
      if (pointInPoly([x, z], c.poly)) return false;
      const [qx, qz] = closestOnPoly(c.poly, x, z);
      if ((x - qx) ** 2 + (z - qz) ** 2 < (r + 1.0) ** 2) return false;
    } else if (c.t === 2) {
      const br = c.hl + Math.max(c.r0, c.r1) + r + 1.0;
      if (dx * dx + dz * dz < br * br) return false;
    }
  }
  return true;
}

{
  // Same placement idea as the forest: walk a deterministic jittered world
  // lattice instead of a small disk around spawn. Eligible green-ground cells
  // have a fixed acceptance chance, so ore fields naturally cover the whole
  // island, including the quiet clearings between tree groves. The scenery
  // and earlier ore nodes are already in the collider grid, so every accepted
  // cell is checked for clearance before it is used.
  const rng = mulberry32(0x5eedd057 | 0);
  const kinds = Object.keys(RESOURCE_TYPES);
  const addResourceNode = (kind, x, z, sc) => {
    const made = resourceNodes.filter((n) => n.kind === kind).length;
    const h = sampleTerrain(x, z), r = 0.63 * sc, y = h;
    const mesh = new THREE.Mesh(resourceNodeGeo, resourceMats[kind]);
    mesh.position.set(x, y + 0.47 * sc, z);
    mesh.scale.setScalar(sc);
    mesh.rotation.y = rng() * Math.PI * 2;
    mesh.name = 'resource_' + kind + '_' + made;
    mesh.updateMatrixWorld(true);
    scene.add(mesh);
    // Exact rendered lumpy-ore surface: horizontal hull slices follow the
    // shrinking cross-sections as the node rises, and the baked world
    // triangles provide the real walkable top for jumping/standing on it.
    // `r`/`topY` stay for placement spacing, clipping and arrow flight bounds.
    const shape = boulderLevels(resourceNodeGeo, mesh.matrixWorld, x, z);
    const col = { t: 0, x, z, r, topY: y + 1.29 * sc, resource: true, baseY: y,
      levels: shape.levels, tris: shape.tris };
    addCollider(col);
    const node = {
      id: kind + '-' + made, type: kind, kind,
      mesh, collider: col, x, y, z, scale: sc, radius: r, height: 1.29 * sc,
      health: RESOURCE_NODE_HITS, maxHealth: RESOURCE_NODE_HITS,
      alive: true, hitsTaken: 0, rewards: RESOURCE_TYPES[kind].rewards, collected: {},
    };
    mesh.userData.resourceNode = node;
    resourceNodes.push(node);
  };

  // Shuffle a bag of kind quotas so every region gets all four kinds without
  // accidentally losing the rare kind to chance. Twelve of each common kind
  // plus two high-quality per 38 nodes keeps the existing ~5% rarity.
  let bag = [];
  const refillBag = () => {
    bag = [];
    for (const kind of kinds) {
      const n = kind === HIGH_QUALITY_RESOURCE_KIND ? 2 : 12;
      for (let i = 0; i < n; i++) bag.push(kind);
    }
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [bag[i], bag[j]] = [bag[j], bag[i]];
    }
  };
  refillBag();

  const spacing = RESOURCE_LATTICE_SPACING;
  const maxExtent = ISLAND_RADIUS + 250;
  const maxNodeR = 0.63 * 1.18 + 1e-6;
  for (let x = -maxExtent; x <= maxExtent; x += spacing) {
    for (let z = -maxExtent; z <= maxExtent; z += spacing) {
      // Jitter within the cell so the result reads as natural scatter rather
      // than a grid, exactly like tree placement.
      const px = x + (rng() - 0.5) * 0.8 * spacing;
      const pz = z + (rng() - 0.5) * 0.8 * spacing;
      const roll = rng(), pick = rng();
      if (roll >= RESOURCE_LATTICE_CHANCE) continue;
      if (!isGreenGround(px, pz, 0.45)) continue;
      if (Math.hypot(px - cabin.x, pz - cabin.z) < 8.0) continue;
      const sc = 0.92 + pick * 0.26;
      if (!resourceSpotClear(px, pz, 0.63 * sc)) continue;
      if (!bag.length) refillBag();
      addResourceNode(bag.pop(), px, pz, sc);
    }
  }
}

// ---------------- Wild hemp bushes ----------------
// Hemp is a dense, knee-to-waist-high herb with a woody green stalk, palmate
// fans of narrow serrated-looking leaflets and tight amber/green flower buds
// at each tip. Every part is procedural low-poly geometry: no external model
// or texture. One merged, vertex-coloured mesh per variant keeps the whole
// island-wide scatter to three instanced draw calls.
const HEMP_REWARD = globalThis.DustRules.HEMP_REWARD;
const HEMP_DYNAMIC_SLOTS = 96; // command-spawned bushes reuse these zeroed instance slots
const hempBushes = [];
const hempVariants = [];
const lowEndHempLOD = { enabled: DUST_QUALITY.lowEnd, near: 0, total: 0, drawn: 0, rebuilds: 0 };
const lowEndHempNear = [];
if (lowEndHempLOD.enabled) DUST_QUALITY.hempLOD = lowEndHempLOD;
function buildHempGeometry(seed) {
  const lowDetail = DUST_QUALITY.lowEnd;
  const rng = mulberry32(seed);
  const positions = [], normals = [], colors = [];
  const col = new THREE.Color();
  const add = (geo, hex) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    g.computeVertexNormals();
    col.setHex(hex);
    const p = g.attributes.position, n = g.attributes.normal;
    for (let i = 0; i < p.count; i++) {
      positions.push(p.getX(i), p.getY(i), p.getZ(i));
      normals.push(n.getX(i), n.getY(i), n.getZ(i));
      colors.push(col.r, col.g, col.b);
    }
    geo.dispose(); if (g !== geo) g.dispose();
  };
  const up = new THREE.Vector3(0, 1, 0), d = new THREE.Vector3(), q = new THREE.Quaternion();
  const leafPalette = [0x79b84e, 0x8bc65c, 0x69a844, 0x97cf65, 0x72b34a];
  const stemPalette = [0x648b3c, 0x719b47, 0x577e36];
  const budPalette = [0xaab86a, 0xc3be70, 0xd4ad5c, 0x93a85e, 0xdcc37a];
  const stalks = [];
  const count = lowDetail ? 3 : 6 + Math.floor(rng() * 3);
  for (let s = 0; s < count; s++) {
    const az = (s / count) * Math.PI * 2 + (rng() - 0.5) * 0.7;
    const lean = 0.07 + rng() * 0.23;
    const h = 1.18 + rng() * 0.62 - lean * 0.25;
    d.set(Math.sin(lean) * Math.cos(az), Math.cos(lean), Math.sin(lean) * Math.sin(az)).normalize();
    const r0 = 0.026 + rng() * 0.012, r1 = 0.014 + rng() * 0.007;
    const g = new THREE.CylinderGeometry(r1, r0, h, lowDetail ? 4 : 6, 1, false);
    q.setFromUnitVectors(up, d); g.applyQuaternion(q);
    g.translate(d.x * h * 0.5, d.y * h * 0.5, d.z * h * 0.5);
    add(g, stemPalette[s % stemPalette.length]);
    stalks.push({ az, lean, h, d: d.clone() });
    // Alternate palmate leaf fans and compact flower clusters up each stalk.
    const nodes = lowDetail ? 2 : 4 + Math.floor(rng() * 2);
    for (let k = 0; k < nodes; k++) {
      const t = 0.25 + (k / nodes) * 0.63;
      const bx = d.x * h * t, by = d.y * h * t, bz = d.z * h * t;
      const fan = lowDetail ? 2 : 5 + Math.floor(rng() * 2);
      for (let j = 0; j < fan; j++) {
        const a = az + (j / fan) * Math.PI * 2 + rng() * 0.32;
        const reach = (0.20 + rng() * 0.15) * (1 - t * 0.24);
        const yy = 0.08 + rng() * 0.30;
        d.set(Math.cos(a) * 0.91, yy, Math.sin(a) * 0.91).normalize();
        const length = reach * (0.90 + rng() * 0.24);
        const halfWidth = 0.060 + rng() * 0.032;
        // Faceted eight-triangle lanceolate leaf (the old 20-triangle
        // icosahedron looked the same at bush scale).
        const leaf = new THREE.OctahedronGeometry(1, 0);
        leaf.scale(halfWidth, length * 0.56, 0.016);
        q.setFromUnitVectors(up, d); leaf.applyQuaternion(q);
        leaf.translate(bx + d.x * length * 0.62, by + d.y * length * 0.62, bz + d.z * length * 0.62);
        add(leaf, leafPalette[Math.floor(rng() * leafPalette.length)]);
      }
      // Dense terminal flowers only on the upper nodes.
      if (!lowDetail && t > 0.63) {
        const buds = 4 + Math.floor(rng() * 3);
        for (let j = 0; j < buds; j++) {
          const a = rng() * Math.PI * 2, rr = 0.018 + rng() * 0.055;
          const bud = new THREE.OctahedronGeometry(0.040 + rng() * 0.034, 0);
          bud.scale(0.86, 1.25, 0.86);
          bud.rotateY(rng() * Math.PI);
          bud.translate(bx + Math.cos(a) * rr, by + 0.015 + rng() * 0.098, bz + Math.sin(a) * rr);
          add(bud, budPalette[Math.floor(rng() * budPalette.length)]);
        }
      }
    }
    // A pointed, resinous crown bud finishes every main cola.
    const tip = new THREE.ConeGeometry(0.060, 0.21, lowDetail ? 4 : 6);
    q.setFromUnitVectors(up, d); tip.applyQuaternion(q);
    tip.translate(d.x * h, d.y * h, d.z * h);
    add(tip, 0x9eaa51);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.computeBoundingBox(); geo.computeBoundingSphere();
  return geo;
}

function setHempBushMatrix(bush) {
  if (!bush) return;
  if (DUST_QUALITY.lowEnd) markLowEndSceneDirty();
  // In low-end mode bush.inst is the compact near-only draw slot assigned by
  // updateLowEndHempLOD; -1 means it is out of range and not drawn. Its world
  // coordinates/state remain canonical, so it reappears correctly on approach.
  if (DUST_QUALITY.lowEnd && !(bush.inst >= 0)) return;
  const m = new THREE.Matrix4();
  if (bush.alive && bush.variant != null && bush.variantMesh) {
    m.compose(new THREE.Vector3(bush.x, bush.y, bush.z),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, bush.yaw || 0, 0)),
      new THREE.Vector3(bush.scale || 1, bush.scale || 1, bush.scale || 1));
  } else m.makeScale(0, 0, 0);
  if (bush.variant != null && hempVariants[bush.variant]) {
    hempVariants[bush.variant].setMatrixAt(bush.inst, m);
    hempVariants[bush.variant].instanceMatrix.needsUpdate = true;
  }
}

function updateLowEndHempLOD() {
  if (!lowEndHempLOD.enabled) return;
  for (const b of lowEndHempNear) b.inst = -1;
  lowEndHempNear.length = 0;
  const cam = camera.position;
  const near = BILLBOARD_DIST + DUST_QUALITY.foliageNearMargin;
  const near2 = near * near;
  const counts = [0, 0, 0], totals = [0, 0, 0];
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3();
  for (const b of hempBushes) {
    if (!b.alive) { b.inst = -1; continue; }
    const v = b.variant;
    if (!(v >= 0 && v < 3) || !hempVariants[v]) { b.inst = -1; continue; }
    totals[v]++;
    const dx = b.x - cam.x, dz = b.z - cam.z;
    if (dx * dx + dz * dz > near2) { b.inst = -1; continue; }
    const slot = counts[v]++;
    b.inst = slot;
    m.compose(p.set(b.x, b.y, b.z), q.setFromEuler(e.set(0, b.yaw || 0, 0)), s.set(b.scale || 1, b.scale || 1, b.scale || 1));
    hempVariants[v].setMatrixAt(slot, m);
    lowEndHempNear.push(b);
  }
  for (let v = 0; v < 3; v++) {
    const mesh = hempVariants[v];
    if (!mesh) continue;
    mesh.count = counts[v];
    mesh.instanceMatrix.needsUpdate = true;
  }
  lowEndHempLOD.near = near;
  lowEndHempLOD.drawn = lowEndHempNear.length;
  lowEndHempLOD.total = totals[0] + totals[1] + totals[2];
  lowEndHempLOD.rebuilds++;
}

{
  const rng = mulberry32(0x4e3b0a17 | 0);
  const spacing = 20;
  const maxExtent = ISLAND_RADIUS - 55;
  const matrices = [[], [], []];
  const hempMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0, side: THREE.DoubleSide });
  capFog(hempMaterial);
  if (DUST_QUALITY.lowEnd) {
    // Low-end hemp is already a much smaller model; collapse it beyond the
    // shared low-end LOD distance. There is no separate hemp billboard, so it
    // fades out of the instancing workload rather than drawing full geometry
    // at every distance across the island.
    const priorHempCompile = hempMaterial.onBeforeCompile;
    hempMaterial.onBeforeCompile = (shader) => {
      if (priorHempCompile) priorHempCompile(shader);
      shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
	mvPosition = instanceMatrix * mvPosition;
	vec3 wOrigin = ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
	if ( distance( wOrigin, cameraPosition ) > ${BILLBOARD_DIST.toFixed(1)} ) {
		gl_Position = vec4( 0.0, 0.0, 0.0, 1.0 );
	} else {
		mvPosition = modelViewMatrix * mvPosition;
		gl_Position = projectionMatrix * mvPosition;
	}
#else
	mvPosition = modelViewMatrix * mvPosition;
	gl_Position = projectionMatrix * mvPosition;
#endif`);
    };
    hempMaterial.customProgramCacheKey = () => 'dust-hemp-low-end-lod-v1';
  }
  for (let x = -maxExtent; x <= maxExtent; x += spacing) {
    for (let z = -maxExtent; z <= maxExtent; z += spacing) {
      const px = x + (rng() - 0.5) * 0.82 * spacing, pz = z + (rng() - 0.5) * 0.82 * spacing;
      const patch = 0.5 + 0.5 * fbm(noiseT, px * 0.0056 + 14.2, pz * 0.0056 + 5.7, 2);
      const roll = rng(), variantRoll = rng(), scaleRoll = rng(), yaw = rng() * Math.PI * 2;
      if (roll > 0.04 + patch * 0.115) continue;
      if (!isGreenGround(px, pz, 0.42)) continue;
      if (Math.hypot(px - cabin.x, pz - cabin.z) < 9) continue;
      const sc = 0.78 + scaleRoll * 0.42;
      if (!resourceSpotClear(px, pz, 0.42 * sc)) continue;
      const variant = Math.floor(variantRoll * 3) % 3;
      const inst = matrices[variant].length;
      const yy = sampleTerrain(px, pz) - 0.025;
      const m = new THREE.Matrix4().compose(new THREE.Vector3(px, yy, pz),
        new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0)), new THREE.Vector3(sc, sc, sc));
      matrices[variant].push(m);
      const id = 'hemp-' + hempBushes.length;
      const bush = { id, type: 'hemp', x: px, y: yy, z: pz, scale: sc, yaw, variant, inst,
        alive: true, radius: 0.5 * sc, height: 1.75 * sc, reward: HEMP_REWARD };
      bush.mesh = null; // assigned after the instanced meshes exist
      hempBushes.push(bush);
    }
  }
  for (let v = 0; v < 3; v++) {
    const geo = buildHempGeometry(0x4e3000 + v * 97);
    const mesh = new THREE.InstancedMesh(geo, hempMaterial, Math.max(1, matrices[v].length) + HEMP_DYNAMIC_SLOTS);
    mesh.count = matrices[v].length + HEMP_DYNAMIC_SLOTS;
    mesh.frustumCulled = false;
    mesh.name = 'hemp_bush_variant_' + v;
    mesh.userData.hempVariant = v;
    for (let i = 0; i < matrices[v].length; i++) mesh.setMatrixAt(i, matrices[v][i]);
    const hiddenHemp = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = matrices[v].length; i < matrices[v].length + HEMP_DYNAMIC_SLOTS; i++) mesh.setMatrixAt(i, hiddenHemp);
    mesh.userData.nextSlot = matrices[v].length; mesh.userData.baseCount = matrices[v].length;
    mesh.instanceMatrix.needsUpdate = true;
    scene.add(mesh);
    hempVariants[v] = mesh;
    for (const b of hempBushes) if (b.variant === v) { b.mesh = mesh; b.variantMesh = mesh; }
  }
  // Set the variant meshes on every record (the loop above already assigns
  // them, this also keeps records usable if another variant had zero sites).
  for (const b of hempBushes) b.variantMesh = hempVariants[b.variant];
  if (lowEndHempLOD.enabled) for (const b of hempBushes) b.inst = -1;
}

// Low-end resource Culling: every ore node is its own Mesh (+ draw call), and
// the island has ~2,000 of them. They are all tiny (80 triangles each), so a
// few dozen draw calls near the player is cheap, while the ~340 in-frustum
// calls seen from the default view add real driver/CPU overhead on old GPUs.
// Visual-only visibility toggling leaves node records, colliders, respawn and
// raycast gameplay untouched (definitions are re-shown when within range).
const lowEndResourceLOD = {
  enabled: DUST_QUALITY.lowEnd,
  visible: 0, hidden: 0, total: 0, radius: DUST_QUALITY.resourceDrawDistance,
};
if (lowEndResourceLOD.enabled) DUST_QUALITY.resourceLOD = lowEndResourceLOD;
function updateLowEndResourceLOD() {
  if (!lowEndResourceLOD.enabled) return;
  const R = DUST_QUALITY.resourceDrawDistance, R2 = R * R;
  const px = pos.x, pz = pos.z;
  let visible = 0, hidden = 0;
  for (const node of resourceNodes) {
    const mesh = node.mesh;
    if (!mesh) continue;
    const dx = node.x - px, dz = node.z - pz;
    const show = !!node.alive && dx * dx + dz * dz <= R2;
    if (mesh.visible !== show) mesh.visible = show;
    if (show) visible++; else hidden++;
  }
  lowEndResourceLOD.visible = visible;
  lowEndResourceLOD.hidden = hidden;
  lowEndResourceLOD.total = visible + hidden;
}

// Sparks: small bright octahedra burst outward on a successful axe/pickaxe
// contact, arc under gravity for a fraction of a second, then shrink away.
const sparks = [];
const SPARK_STATS = { totalSpawned: 0, events: 0, lastTool: null, lastTarget: null };
const sparkGeo = new THREE.OctahedronGeometry(0.038, 0);
const sparkMaterials = [
  new THREE.MeshBasicMaterial({ color: 0xfff0a0, transparent: true, opacity: 0.98, depthWrite: false, blending: THREE.AdditiveBlending }),
  new THREE.MeshBasicMaterial({ color: 0xffad32, transparent: true, opacity: 0.98, depthWrite: false, blending: THREE.AdditiveBlending }),
  new THREE.MeshBasicMaterial({ color: 0xff6b1c, transparent: true, opacity: 0.96, depthWrite: false, blending: THREE.AdditiveBlending }),
];

function spawnToolSparks(point, normal, tool, targetKind, count = 14) {
  SPARK_STATS.events++;
  SPARK_STATS.lastTool = tool;
  SPARK_STATS.lastTarget = targetKind;
  const n = normal && normal.lengthSq() > 1e-8 ? normal.clone().normalize() : new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < count; i++) {
    const mesh = new THREE.Mesh(sparkGeo, sparkMaterials[i % sparkMaterials.length]);
    mesh.name = 'spark';
    mesh.position.copy(point).addScaledVector(n, 0.07);
    const baseScale = 0.65 + Math.random() * 0.9;
    mesh.scale.setScalar(baseScale);
    scene.add(mesh);
    // Cone-shaped burst around the surface normal with a lively upward kick.
    const rx = (Math.random() - 0.5) * 2.0, rz = (Math.random() - 0.5) * 2.0;
    const vel = new THREE.Vector3(n.x + rx, n.y + Math.random() * 1.1 + 0.25, n.z + rz).normalize()
      .multiplyScalar(1.5 + Math.random() * 4.2);
    // Every pick-family tool (metal pickaxe, stone pickaxe, the rock) throws
    // the brighter, faster metal-ore burst; the shared table defines the
    // family so a future tier inherits it without another branch.
    const sparkKind = (globalThis.DustRules && globalThis.DustRules.toolDef && globalThis.DustRules.toolDef(tool) || {}).kind;
    if (targetKind === 'metal' && (sparkKind === 'pickaxe' || sparkKind === 'rock')) vel.multiplyScalar(1.2);
    const maxLife = 0.24 + Math.random() * 0.30;
    sparks.push({ mesh, vel, life: maxLife, maxLife, baseScale });
    SPARK_STATS.totalSpawned++;
  }
}

function updateSparks(dt) {
  for (let i = sparks.length - 1; i >= 0; i--) {
    const s = sparks[i];
    s.life -= dt;
    if (s.life <= 0) {
      scene.remove(s.mesh);
      sparks.splice(i, 1);
      continue;
    }
    s.vel.y -= 11.5 * dt;
    s.mesh.position.addScaledVector(s.vel, dt);
    s.mesh.rotation.x += 9 * dt; s.mesh.rotation.z += 7 * dt;
    s.mesh.scale.setScalar(s.baseScale * Math.max(0.02, s.life / s.maxLife));
  }
}

// Arrow blood splatter: crimson droplets that fan out and arc like the impact
// sparks, but use normal blending and a heavier fall. A body hit is a compact
// burst; a headshot uses many more, larger, faster and longer-lived droplets
// (over twice the count, more than twice the top speed, about twice the life)
// so the two hit types are visibly and measurably distinct.
const bloodDrops = [];
const BLOOD_CONFIG = {
  body: { count: 24, minSpeed: 1.3, speedRange: 4.0, minLife: 0.30, lifeRange: 0.34,
    minScale: 0.70, scaleRange: 0.85, gravity: 12.5, spread: 1.15, up: 0.32 },
  headshot: { count: 56, minSpeed: 3.0, speedRange: 8.8, minLife: 0.62, lifeRange: 0.62,
    minScale: 1.15, scaleRange: 1.65, gravity: 15.5, spread: 1.75, up: 0.55 },
};
const BLOOD_STATS = {
  events: 0, bodyEvents: 0, headshotEvents: 0, totalSpawned: 0,
  lastZone: null, lastTarget: null, lastCount: 0,
  lastMinSpeed: 0, lastMaxSpeed: 0, lastMinLife: 0, lastMaxLife: 0, lastMaxScale: 0,
  lastPoint: null, lastDirection: null,
};
const bloodGeo = new THREE.OctahedronGeometry(0.05, 0);
const bloodMaterials = [
  new THREE.MeshBasicMaterial({ color: 0x7c0b14, transparent: true, opacity: 0.97, depthWrite: false }),
  new THREE.MeshBasicMaterial({ color: 0xb3151e, transparent: true, opacity: 0.97, depthWrite: false }),
  new THREE.MeshBasicMaterial({ color: 0xdc2f32, transparent: true, opacity: 0.94, depthWrite: false }),
];

function spawnBloodSplatter(point, incoming, zone = 'body', targetId = null) {
  const headshot = zone === 'headshot';
  const cfg = headshot ? BLOOD_CONFIG.headshot : BLOOD_CONFIG.body;
  const back = incoming && incoming.lengthSq() > 1e-8
    ? incoming.clone().normalize().negate() : new THREE.Vector3(0, 1, 0);
  BLOOD_STATS.events++;
  if (headshot) BLOOD_STATS.headshotEvents++; else BLOOD_STATS.bodyEvents++;
  BLOOD_STATS.lastZone = headshot ? 'headshot' : 'body';
  BLOOD_STATS.lastTarget = targetId;
  BLOOD_STATS.lastCount = cfg.count;
  BLOOD_STATS.lastPoint = [+point.x.toFixed(3), +point.y.toFixed(3), +point.z.toFixed(3)];
  BLOOD_STATS.lastDirection = [+back.x.toFixed(4), +back.y.toFixed(4), +back.z.toFixed(4)];
  let minSpeed = Infinity, maxSpeed = 0, minLife = Infinity, maxLife = 0, maxScale = 0;
  for (let i = 0; i < cfg.count; i++) {
    const mesh = new THREE.Mesh(bloodGeo, bloodMaterials[i % bloodMaterials.length]);
    mesh.name = 'blood-drop';
    mesh.position.copy(point).addScaledVector(back, 0.04 + Math.random() * 0.08);
    const baseScale = cfg.minScale + Math.random() * cfg.scaleRange;
    const stretch = 0.75 + Math.random() * 0.65;
    const scale = [baseScale * stretch, baseScale * (1.0 + Math.random() * 0.45), baseScale * stretch];
    mesh.scale.set(scale[0], scale[1], scale[2]);
    mesh.rotation.set(Math.random() * Math.PI * 2, Math.random() * Math.PI * 2, Math.random() * Math.PI * 2);
    scene.add(mesh);
    // Fan out from the impact: broadly around the arrow's incoming axis with
    // a lively upward component so droplets arc and are readable in motion.
    const rx = (Math.random() - 0.5) * 2 * cfg.spread;
    const rz = (Math.random() - 0.5) * 2 * cfg.spread;
    const ry = cfg.up + (Math.random() - 0.25) * (headshot ? 1.35 : 1.0);
    const speed = cfg.minSpeed + Math.random() * cfg.speedRange;
    const vel = new THREE.Vector3(back.x + rx, back.y * 0.55 + ry, back.z + rz)
      .normalize().multiplyScalar(speed);
    const life = cfg.minLife + Math.random() * cfg.lifeRange;
    bloodDrops.push({ mesh, vel, life, maxLife: life, scale, gravity: cfg.gravity });
    minSpeed = Math.min(minSpeed, speed); maxSpeed = Math.max(maxSpeed, speed);
    minLife = Math.min(minLife, life); maxLife = Math.max(maxLife, life);
    maxScale = Math.max(maxScale, baseScale);
    BLOOD_STATS.totalSpawned++;
  }
  BLOOD_STATS.lastMinSpeed = +minSpeed.toFixed(3); BLOOD_STATS.lastMaxSpeed = +maxSpeed.toFixed(3);
  BLOOD_STATS.lastMinLife = +minLife.toFixed(3); BLOOD_STATS.lastMaxLife = +maxLife.toFixed(3);
  BLOOD_STATS.lastMaxScale = +maxScale.toFixed(3);
}

function updateBlood(dt) {
  for (let i = bloodDrops.length - 1; i >= 0; i--) {
    const s = bloodDrops[i];
    s.life -= dt;
    if (s.life <= 0) {
      scene.remove(s.mesh);
      bloodDrops.splice(i, 1);
      continue;
    }
    s.vel.y -= s.gravity * dt;
    s.vel.multiplyScalar(Math.exp(-1.25 * dt));
    s.mesh.position.addScaledVector(s.vel, dt);
    s.mesh.rotation.x += 9 * dt; s.mesh.rotation.y += 6 * dt; s.mesh.rotation.z -= 7 * dt;
    const k = Math.max(0.02, Math.min(1, s.life / (s.maxLife * 0.68)));
    s.mesh.scale.set(s.scale[0] * k, s.scale[1] * k, s.scale[2] * k);
  }
}

// Push the player out of a convex footprint. The polygon is CCW in XZ, so
// (ez, -ex) is its outward normal and an interior point has every edge at or
// behind it. Resolve against whichever edge or vertex is closest.
// p and v are {x,z} / {vx,vz}-shaped: the player passes pos/vel, thrown
// items pass their mesh position and velocity.
function resolvePolygon(poly, pr, p, v) {
  let inside = true;
  let edgeNx = 0, edgeNz = 0, edgeDepth = Infinity;
  let qx = 0, qz = 0, minD2 = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const ex = b[0] - a[0], ez = b[1] - a[1];
    const el = Math.hypot(ex, ez);
    if (el < 1e-9) continue;
    const onx = ez / el, onz = -ex / el; // outward normal
    const sd = (p.x - a[0]) * onx + (p.z - a[1]) * onz;
    if (sd > 0) inside = false;
    else if (-sd < edgeDepth) { edgeDepth = -sd; edgeNx = onx; edgeNz = onz; }
    let t = ((p.x - a[0]) * ex + (p.z - a[1]) * ez) / (el * el);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const cx = a[0] + ex * t, cz = a[1] + ez * t;
    const dx = p.x - cx, dz = p.z - cz;
    const d2 = dx * dx + dz * dz;
    if (d2 < minD2) { minD2 = d2; qx = cx; qz = cz; }
  }
  if (inside) {
    // Deep inside: leave through the nearest edge. (Taking the *farthest*
    // edge teleported the player across the rock, so it now uses the min.)
    if (!Number.isFinite(edgeDepth)) return;
    p.x += edgeNx * (pr + edgeDepth);
    p.z += edgeNz * (pr + edgeDepth);
    const vn = v.vx * edgeNx + v.z * edgeNz;
    if (vn < 0) { v.vx -= vn * edgeNx; v.z -= vn * edgeNz; }
  } else {
    const d = Math.sqrt(minD2);
    if (d >= pr) return;
    const nx = d > 1e-4 ? (p.x - qx) / d : 1;
    const nz = d > 1e-4 ? (p.z - qz) / d : 0;
    p.x = qx + nx * pr;
    p.z = qz + nz * pr;
    const vn = v.vx * nx + v.z * nz;
    if (vn < 0) { v.vx -= vn * nx; v.z -= vn * nz; }
  }
}

// Push a circle out of a cylindrical trunk. No-op when already clear.
function pushOutCircle(cx, cz, cr, r, p, v) {
  const dx = p.x - cx, dz = p.z - cz;
  const d = Math.hypot(dx, dz);
  if (d >= cr + r) return;
  const nx = d < 1e-4 ? 1 : dx / d;
  const nz = d < 1e-4 ? 0 : dz / d;
  p.x = cx + nx * (cr + r);
  p.z = cz + nz * (cr + r);
  const vn = v.vx * nx + v.z * nz;
  if (vn < 0) { v.vx -= vn * nx; v.z -= vn * nz; }
}

// Push a box (cabin walls, fireplace mass, table, building pieces) out of the
// given point. World <-> local via the box yaw: local = R(-yaw)*offset, and a
// local direction (a,b) points world-ward as (a*cs + b*sn, -a*sn + b*cs).
function pushOutBox(c, r, p, v) {
  const dx = p.x - c.x, dz = p.z - c.z;
  const lx = dx * c.cs - dz * c.sn;
  const lz = dx * c.sn + dz * c.cs;
  if (Math.abs(lx) < c.hx && Math.abs(lz) < c.hz) {
    // Inside: leave through the nearest face.
    const ex = c.hx - Math.abs(lx), ez = c.hz - Math.abs(lz);
    const lnx = ex < ez ? (lx >= 0 ? 1 : -1) : 0;
    const lnz = ex < ez ? 0 : (lz >= 0 ? 1 : -1);
    const wnx = lnx * c.cs + lnz * c.sn;
    const wnz = -lnx * c.sn + lnz * c.cs;
    const push = Math.min(ex, ez) + r;
    p.x += wnx * push;
    p.z += wnz * push;
    const vn = v.vx * wnx + v.z * wnz;
    if (vn < 0) { v.vx -= vn * wnx; v.z -= vn * wnz; }
  } else {
    // Outside: push out along the normal of the closest box point.
    const clx = THREE.MathUtils.clamp(lx, -c.hx, c.hx);
    const clz = THREE.MathUtils.clamp(lz, -c.hz, c.hz);
    const ddx = lx - clx, ddz = lz - clz;
    const d2 = ddx * ddx + ddz * ddz;
    if (d2 >= r * r) return;
    const d = Math.sqrt(d2);
    const lnx = d > 1e-4 ? ddx / d : (lx >= 0 ? 1 : -1);
    const lnz = d > 1e-4 ? ddz / d : (lz >= 0 ? 1 : -1);
    const wnx = lnx * c.cs + lnz * c.sn;
    const wnz = -lnx * c.sn + lnz * c.cs;
    p.x = c.x + clx * c.cs + clz * c.sn + wnx * r;
    p.z = c.z - clx * c.sn + clz * c.cs + wnz * r;
    const vn = v.vx * wnx + v.z * wnz;
    if (vn < 0) { v.vx -= vn * wnx; v.z -= vn * wnz; }
  }
}

// True when the player's circular footprint at (x,z) overlaps a solid box or
// convex polygon collider. Used by the vertical head/ceiling test: only a
// body actually underneath a slab may bump its underside.
function footprintOverlap(c, x, z, r) {
  if (c.t === 4) {
    const dx = x - c.x, dz = z - c.z;
    const lx = dx * c.cs - dz * c.sn;
    const lz = dx * c.sn + dz * c.cs;
    if (Math.abs(lx) <= c.hx && Math.abs(lz) <= c.hz) return true;
    const qx = THREE.MathUtils.clamp(lx, -c.hx, c.hx);
    const qz = THREE.MathUtils.clamp(lz, -c.hz, c.hz);
    const ddx = lx - qx, ddz = lz - qz;
    return ddx * ddx + ddz * ddz < r * r;
  }
  if (c.t === 5) {
    if (pointInPoly([x, z], c.poly)) return true;
    const [qx, qz] = closestOnPoly(c.poly, x, z);
    return (x - qx) * (x - qx) + (z - qz) * (z - qz) < r * r;
  }
  return false;
}

// Push the player out of anything solid at their feet. Trunks resolve as
// circles. Boulders (t: 3) and fallen wood (t: 2) resolve against the convex
// footprint of what is visible at the player's height, so blocking matches the
// shape on screen. A log only blocks where its crest stands above a step-over,
// so twigs lie underfoot and only thick boughs trip you.
function resolveCollisions() {
  const pr = PLAYER_RADIUS;
  for (const c of nearbyColliders(pos.x, pos.z)) {
    if (c.t === 2) {
      if (!c.alive) continue; // ground away: deadwood no longer blocks
      if (c.tris) {
        // Full trunks expose their rendered upper triangle as walkable ground.
        // If the feet are on it (or within one step below it), this body is
        // standing on the trunk, not walking into its side.
        const surf = topSurfaceAt(c.tris, pos.x, pos.z);
        if (surf && surf.y - pos.y <= STEP_OVER + 1e-3) continue;
      } else {
        const u = THREE.MathUtils.clamp(
          (pos.x - c.x) * c.hx + (pos.z - c.z) * c.hz, -c.hl, c.hl);
        const rr = c.r0 + (c.r1 - c.r0) * ((u + c.hl) / (2 * c.hl));
        const uh = THREE.MathUtils.clamp(u, -c.hlx, c.hlx);
        const top = c.seat + c.slope * uh + rr * 1.15;
        if (top - pos.y <= STEP_OVER) continue; // thin twigs: walk over them
      }
      resolvePolygon(c.poly, pr, pos, vel);
    } else if (c.t === 3) {
      // Resolve against only the rock cross-sections the body band covers, so
      // the block follows the rock's own silhouette at the player's elevation.
      // If the baked rock surface is at/just below the feet, the player is
      // standing on or stepping up onto the rock: do not shove them off it.
      if (c.tris) {
        const surf = topSurfaceAt(c.tris, pos.x, pos.z);
        if (surf && surf.y - pos.y <= STEP_OVER + 1e-3) continue;
      }
      const yLo = pos.y, yHi = pos.y + PLAYER_HEIGHT;
      for (const lv of c.levels) {
        if (lv.y >= yLo && lv.y <= yHi) resolvePolygon(lv.poly, pr, pos, vel);
      }
    } else if (c.t === 4) {
      // Oriented box (cabin walls, fireplace mass, table, building pieces).
      // World <-> local via the box yaw: local = R(-yaw)*offset, and a local
      // direction (a,b) points world-ward as (a*cs + b*sn, -a*sn + b*cs).
      // Walls built by the building system carry y0/y1: the box only blocks
      // where the body band actually overlaps it, so doorways and window
      // openings stay passable. Feet at or above the box top count as clear:
      // a floor slab seated flush over a wall band (top = base + WALL_H)
      // would otherwise be shoved sideways by a wall entirely below it.
      // Legacy boxes without bounds block always.
      if (c.y0 !== undefined) {
        const yHi = pos.y + PLAYER_HEIGHT;
        // Touching the underside counts as clear here: upward head collision
        // is resolved vertically in updatePlayer, not by shoving sideways.
        if (yHi <= c.y0 + 1e-6 || pos.y >= c.y1 - (c.stepAllow || 0)) continue;
      }
      // Stair rungs/landing opt into a slim lateral clearance too (c.hr):
      // their staircase is exactly one player-width wide, so a full 0.6 m
      // pushout would let neighbouring rungs shove a climber sideways.
      pushOutBox(c, c.hr !== undefined ? c.hr : pr, pos, vel);
    } else if (c.t === 5) {
      // Convex-poly collider (triangle foundations, triangle floors) with the
      // same y0/y1 body-band gating as boxes (feet at or above the top clear,
      // stepAllow ledge below it), so low edges stay step-upable instead of
      // turning into invisible walls.
      if (c.y0 !== undefined) {
        const yHi = pos.y + PLAYER_HEIGHT;
        if (yHi <= c.y0 + 1e-6 || pos.y >= c.y1 - (c.stepAllow || 0)) continue;
      }
      resolvePolygon(c.poly, pr, pos, vel);
    } else if (c.t === 6) {
      // Inclined stair stringer (an oriented box, t: 6). The staircase is
      // exactly one player-width wide, so rails use a slim body clearance:
      // enough to fence the sides, while the middle of each lane stays fully
      // walkable. A player's vertical axis is tested against the rail's own
      // box (expanded by that clearance), and a contact is pushed out along
      // the rail's horizontal lateral axis.
      const H = PLAYER_HEIGHT, r = 0.05;
      const rx = pos.x - c.x, ry = pos.y - c.y, rz = pos.z - c.z;
      const ox = rx * c.ax.x + ry * c.ax.y + rz * c.ax.z;
      const oy = rx * c.ay.x + ry * c.ay.y + rz * c.ay.z;
      const oz = rx * c.az.x + ry * c.az.y + rz * c.az.z;
      const ex = c.hx + r, ey = c.hy + r, ez = c.hz + r;
      // Direction of the player's feet->head segment in the rail's local box.
      const dx = H * c.ax.y, dy = H * c.ay.y, dz = H * c.az.y;
      let t0 = 0, t1 = 1;
      let hit = true;
      for (const [o, d, e] of [[ox, dx, ex], [oy, dy, ey], [oz, dz, ez]]) {
        if (Math.abs(d) < 1e-9) { if (Math.abs(o) > e) { hit = false; break; } continue; }
        let a = (-e - o) / d, b = (e - o) / d;
        if (a > b) { const s = a; a = b; b = s; }
        if (a > t0) t0 = a;
        if (b < t1) t1 = b;
        if (t0 > t1) { hit = false; break; }
      }
      if (!hit) continue;
      const side = ox >= 0 ? 1 : -1;
      const push = (ex - Math.abs(ox)) * side;
      const nx = c.ax.x * side, nz = c.ax.z * side;
      pos.x += c.ax.x * push;
      pos.z += c.ax.z * push;
      const vn = vel.x * nx + vel.z * nz;
      if (vn < 0) { vel.x -= vn * nx; vel.z -= vn * nz; }
    } else {
      // Cylinders (t: 0). Trunks stay simple full-height circles; harvestable
      // ore nodes and clay furnaces are real jumpable solids whose sides follow
      // their rendered silhouette. Once the feet are over a real top (within
      // one step), skip horizontal pushout so the ground logic can land/snap
      // them onto it instead of shoving them off the edge forever.
      if (c.furnace) {
        const supportH = propTopSupportAt(c, pos.x, pos.z);
        if (supportH !== null && supportH - pos.y <= STEP_OVER + 1e-3) continue;
        const rr = radialProfileBandRadius(c, pos.y, pos.y + PLAYER_HEIGHT);
        if (rr > 0) pushOutCircle(c.x, c.z, rr, pr, pos, vel);
      } else if (c.resource && c.tris) {
        const supportH = propTopSupportAt(c, pos.x, pos.z);
        if (supportH !== null && supportH - pos.y <= STEP_OVER + 1e-3) continue;
        if (c.levels && c.levels.length) {
          const yLo = pos.y, yHi = pos.y + PLAYER_HEIGHT;
          for (const lv of c.levels) {
            if (lv.y >= yLo && lv.y <= yHi) resolvePolygon(lv.poly, pr, pos, vel);
          }
        } else pushOutCircle(c.x, c.z, c.r, pr, pos, vel);
      } else {
        pushOutCircle(c.x, c.z, c.r, pr, pos, vel);
      }
    }
  }
}

// ---------------- Ocean ----------------
// 64×64 is ample for the long wavelengths of the three-sine swell. The old
// 256×256 grid updated and recomputed normals for 66k vertices on the main
// thread every frame (~13 ms here) for sub-pixel detail at island scale.
const waterGeo = new THREE.PlaneGeometry(WORLD_SIZE * 6, WORLD_SIZE * 6, 64, 64);
waterGeo.rotateX(-Math.PI / 2);
const WATER_BASE = new THREE.Color(0x1d6fa8);
const waterTimeUniform = { value: 0 };
const waterMat = DUST_QUALITY.lowEnd
  ? new THREE.MeshLambertMaterial({ color: WATER_BASE })
  : new THREE.MeshStandardMaterial({ color: WATER_BASE, transparent: true, opacity: 0.84, roughness: 0.25, metalness: 0.05 });
capFog(waterMat);
if (DUST_QUALITY.lowEnd) {
  // Low-end ocean: the three-sine swell and its analytic normals run in the
  // vertex shader instead of rewriting 4,225 positions and recomputing all
  // normals on the CPU every frame (~1 ms/frame saved). The material is
  // opaque Lambert so the ocean also avoids the transparent PBR pass.
  const priorWaterCompile = waterMat.onBeforeCompile;
  waterMat.onBeforeCompile = (shader) => {
    if (priorWaterCompile) priorWaterCompile(shader);
    shader.uniforms.uWaterTime = waterTimeUniform;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
uniform float uWaterTime;
float dustWaterWaves( vec2 p ) {
  float t = uWaterTime;
  return 2.8 * sin( p.x * 0.0055 + t * 1.1 ) + 1.8 * sin( p.y * 0.007 - t * 0.9 ) + 1.2 * sin( ( p.x + p.y ) * 0.009 + t * 1.6 );
}
vec3 dustWaterNormal( vec2 p ) {
  float t = uWaterTime;
  float dx = 2.8 * 0.0055 * cos( p.x * 0.0055 + t * 1.1 ) + 1.2 * 0.009 * cos( ( p.x + p.y ) * 0.009 + t * 1.6 );
  float dz = 1.8 * 0.007 * cos( p.y * 0.007 - t * 0.9 ) + 1.2 * 0.009 * cos( ( p.x + p.y ) * 0.009 + t * 1.6 );
  return normalize( vec3( -dx, 1.0, -dz ) );
}`).replace('#include <beginnormal_vertex>', `vec3 objectNormal = dustWaterNormal( position.xz );
#ifdef USE_TANGENT
  vec3 objectTangent = vec3( tangent.xyz );
#endif`).replace('#include <begin_vertex>', `#include <begin_vertex>
transformed.y += dustWaterWaves( position.xz );`);
  };
  waterMat.customProgramCacheKey = () => 'dust-low-end-water-v1';
}
const water = new THREE.Mesh(waterGeo, waterMat);
scene.add(water);

const waterPos = waterGeo.attributes.position;
function updateWater(t) {
  if (DUST_QUALITY.lowEnd) { waterTimeUniform.value = t; return; }
  for (let i = 0; i < waterPos.count; i++) {
    const x = waterPos.getX(i), z = waterPos.getZ(i);
    waterPos.setY(i,
      2.8 * Math.sin(x * 0.0055 + t * 1.1) +
      1.8 * Math.sin(z * 0.007 - t * 0.9) +
      1.2 * Math.sin((x + z) * 0.009 + t * 1.6)
    );
  }
  waterPos.needsUpdate = true;
  waterGeo.computeVertexNormals();
}
