'use strict';
// Dust client stage: Harvestable ore-node models/distribution, tool sparks, blood particles and ocean animation.
// Loaded in manifest order by client/boot.js as a classic script so stages share
// the same global lexical environment. See client/README.md before editing.
// ---------------- Harvestable rock nodes & tool sparks ----------------
// Stone, metal and sulfur share one lovingly lumpy low-poly boulder geometry.
// A rare high-quality metal node uses that exact same shape with a brighter
// crystalline ore texture and a polished-metal PBR response. Every kind is
// scattered with a fixed seed (reproducible across runs): the three common
// kinds have a few starter nodes in the open clearing around spawn and cover
// the rest of the island; high-quality metal occurs roughly once per 20 nodes.
const RESOURCE_NODE_HITS = 14;
const RESOURCE_NODE_COUNT_PER_TYPE = 20;
const HIGH_QUALITY_RESOURCE_KIND = 'high_quality_metal';
const HIGH_QUALITY_NODE_COUNT = 3; // 3 of 63 live nodes = 4.76%, roughly one in 20
const RESOURCE_TYPES = {
  stone: {
    label: 'Stone Node', color: '#8c9297',
    rewards: { stone: 1000 },
  },
  metal: {
    label: 'Metal Node', color: '#4b535c',
    rewards: { metal_ore: 600, high_quality_metal_ore: 2 },
  },
  sulfur: {
    label: 'Sulfur Node', color: '#858a8f',
    rewards: { sulfur_ore: 300 },
  },
  [HIGH_QUALITY_RESOURCE_KIND]: {
    label: 'High Quality Metal Node', color: '#aebdca',
    rewards: { metal_ore: 400, high_quality_metal_ore: 20 },
    rare: true, highQuality: true,
  },
};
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
  const rng = mulberry32(0x5eedd057 | 0);
  const rareKinds = [HIGH_QUALITY_RESOURCE_KIND];
  const kinds = Object.keys(RESOURCE_TYPES).filter((k) => !rareKinds.includes(k));
  const nearSpawn = 3; // first three of each kind in the open area around spawn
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

  // A few friendly starter nodes in the clearing around spawn...
  for (const kind of kinds) {
    let made = 0, attempts = 0;
    while (made < nearSpawn && attempts < 60000) {
      attempts++;
      const a = rng() * Math.PI * 2, rr = 8 + rng() * 19;
      const x = SPAWN[0] + Math.cos(a) * rr, z = SPAWN[2] + Math.sin(a) * rr;
      if (!isGreenGround(x, z, 0.45)) continue;
      if (Math.hypot(x - cabin.x, z - cabin.z) < 8.0) continue;
      const sc = 0.92 + rng() * 0.26, r = 0.63 * sc;
      if (!resourceSpotClear(x, z, r)) continue;
      addResourceNode(kind, x, z, sc);
      made++;
    }
  }

  // ...then cover the WHOLE island, not just a disk around spawn. Build a
  // deterministic field of eligible green-ground sites across the full world
  // bounds (off beaches, snow and steep rocky faces, and clear of scenery),
  // then greedily pick the site farthest from everything already placed. That
  // farthest-point covering spreads the remaining nodes evenly into every
  // quadrant/region out to the far coast instead of clustering by chance.
  const farSlots = (RESOURCE_NODE_COUNT_PER_TYPE - nearSpawn) * kinds.length;
  const maxNodeR = 0.63 * 1.18 + 1e-6;
  const field = [];
  const GRID_STEP = 32;
  for (let x = -ISLAND_RADIUS; x <= ISLAND_RADIUS; x += GRID_STEP) {
    for (let z = -ISLAND_RADIUS; z <= ISLAND_RADIUS; z += GRID_STEP) {
      if (!isGreenGround(x, z, 0.42)) continue;
      if (Math.hypot(x - cabin.x, z - cabin.z) < 8.0) continue;
      if (!resourceSpotClear(x, z, maxNodeR)) continue;
      field.push([x, z]);
    }
  }
  const seeded = resourceNodes.map((n) => [n.x, n.z]);
  // Nearest-squared-distance from each field site to the placed anchors.
  let minD2 = field.map(([x, z]) => {
    let best = Infinity;
    for (const [sx, sz] of seeded) { const d = (x - sx) * (x - sx) + (z - sz) * (z - sz); if (d < best) best = d; }
    return best;
  });
  const picked = [];
  const farByKind = Object.fromEntries(kinds.map((k) => [k, []]));
  for (let i = 0; i < farSlots && field.length; i++) {
    let bi = -1, bd = -1;
    for (let j = 0; j < field.length; j++) if (minD2[j] > bd) { bd = minD2[j]; bi = j; }
    if (bi < 0) break;
    const [px, pz] = field[bi];
    picked.push([px, pz]);
    farByKind[kinds[i % kinds.length]].push([px, pz]);
    minD2[bi] = -1;
    for (let j = 0; j < field.length; j++) {
      if (minD2[j] < 0) continue;
      const d = (field[j][0] - px) * (field[j][0] - px) + (field[j][1] - pz) * (field[j][1] - pz);
      if (d < minD2[j]) minD2[j] = d;
    }
  }
  for (const kind of kinds) {
    for (const [x, z] of farByKind[kind]) {
      const sc = 0.92 + rng() * 0.26;
      addResourceNode(kind, x, z, sc);
    }
  }
  // Rare high-quality metal: after the common kinds are anchored, add only
  // HIGH_QUALITY_NODE_COUNT sites (3 of 63 = 4.76%, approximately one in 20).
  // They take the next farthest-point sites so the rare nodes are also spread
  // over the island instead of clustering around one lucky spot.
  for (let r = 0; r < HIGH_QUALITY_NODE_COUNT; r++) {
    let bi = -1, bd = -1;
    for (let j = 0; j < field.length; j++) if (minD2[j] > bd) { bd = minD2[j]; bi = j; }
    if (bi < 0) break;
    const [px, pz] = field[bi];
    minD2[bi] = -1;
    for (let j = 0; j < field.length; j++) {
      if (minD2[j] < 0) continue;
      const d = (field[j][0] - px) ** 2 + (field[j][1] - pz) ** 2;
      if (d < minD2[j]) minD2[j] = d;
    }
    const kind = rareKinds[0];
    const sc = 0.92 + rng() * 0.26;
    addResourceNode(kind, px, pz, sc);
  }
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
    if (tool === 'pickaxe' && targetKind === 'metal') vel.multiplyScalar(1.2);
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
const waterGeo = new THREE.PlaneGeometry(WORLD_SIZE * 6, WORLD_SIZE * 6, 256, 256);
waterGeo.rotateX(-Math.PI / 2);
const WATER_BASE = new THREE.Color(0x1d6fa8);
const waterMat = new THREE.MeshStandardMaterial({
  color: WATER_BASE, transparent: true, opacity: 0.84, roughness: 0.25, metalness: 0.05
});
capFog(waterMat);
const water = new THREE.Mesh(waterGeo, waterMat);
scene.add(water);

const waterPos = waterGeo.attributes.position;
function updateWater(t) {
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

