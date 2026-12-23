'use strict';
// Dust client stage: Cabin, sampled terrain/ground helpers, solid prop-top helpers, and decorative ground foliage variety/scattering.
// Loaded in manifest order by client/boot.js as a classic script so stages share
// the same global lexical environment. See client/README.md before editing.
// ---------------- Cabin ----------------
// A log cabin on a stone foundation, placed near the spawn point. The terrain
// slopes everywhere, so the foundation is a box that sinks into the hill and
// its top face becomes the flat platform the cabin sits on. The doorway
// (local -Z) faces downhill so the step up onto the platform stays walkable,
// with two stone stoops bridging any remainder. floorRegions + groundAt()
// register the platform and stoops as real floor, so the player can walk in
// through the open doorway (no door leaf, just the gap between the log ends).
//
// Local frame: origin at the cabin center, y = 0 at the platform top.

// Is (x,z) inside a floor region? Regions are oriented boxes unless they
// carry a triangle footprint (f.tri: three CCW world points), in which case
// the point must pass the three edge half-plane tests instead.
function floorRegionContains(f, x, z) {
  if (f.tri) {
    const t = f.tri;
    const s1 = (t[1][0] - t[0][0]) * (z - t[0][1]) - (t[1][1] - t[0][1]) * (x - t[0][0]);
    const s2 = (t[2][0] - t[1][0]) * (z - t[1][1]) - (t[2][1] - t[1][1]) * (x - t[1][0]);
    const s3 = (t[0][0] - t[2][0]) * (z - t[2][1]) - (t[0][1] - t[2][1]) * (x - t[2][0]);
    return (s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0);
  }
  const dx = x - f.cx, dz = z - f.cz;
  const lx = dx * f.cs - dz * f.sn - f.ox;
  const lz = dx * f.sn + dz * f.cs - f.oz;
  return Math.abs(lx) <= f.hx && Math.abs(lz) <= f.hz;
}

function groundAt(x, z) {
  let h = sampleTerrain(x, z);
  for (const f of floorRegions) {
    if (floorRegionContains(f, x, z)) h = Math.max(h, f.top);
  }
  return h;
}

// Highest solid point directly above (x,z) on a baked triangle set, together
// with the height-field gradient of the surface that supplied it. Rocks and
// fallen logs use the very triangles that are rendered, so their walkable
// tops are faceted/sloped exactly like the visible mesh rather than a stack
// of coarse horizontal slabs.
function topSurfaceAt(tris, x, z) {
  let bestY = -Infinity, bestGx = 0, bestGz = 0;
  for (let i = 0; i < tris.length; i += 9) {
    const x1 = tris[i], y1 = tris[i + 1], z1 = tris[i + 2];
    const x2 = tris[i + 3], y2 = tris[i + 4], z2 = tris[i + 5];
    const x3 = tris[i + 6], y3 = tris[i + 7], z3 = tris[i + 8];
    const e1x = x2 - x1, e1z = z2 - z1, e2x = x3 - x1, e2z = z3 - z1;
    const det = e1x * e2z - e2x * e1z;
    if (Math.abs(det) < 1e-10) continue;
    const px = x - x1, pz = z - z1;
    const u = (px * e2z - e2x * pz) / det;
    const v = (e1x * pz - px * e1z) / det;
    if (u < -1e-6 || v < -1e-6 || u + v > 1 + 1e-6) continue;
    const y = y1 + u * (y2 - y1) + v * (y3 - y1);
    if (y <= bestY) continue;
    bestY = y;
    // Plane normal n = (v2-v1) x (v3-v1); height-field gradient is (-nx/ny, -nz/ny).
    const e1y = y2 - y1, e2y = y3 - y1;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    bestGx = -nx / ny;
    bestGz = -nz / ny;
  }
  return bestY > -Infinity ? { y: bestY, gx: bestGx, gz: bestGz } : null;
}

// Highest rock/log top the feet can currently stand on or step up to.
function organicSurfaceAt(x, z, feetY) {
  const lim = feetY + STEP_OVER + 1e-3;
  let best = null;
  for (const c of nearbyColliders(x, z)) {
    if (!c.tris) continue;
    if (c.t === 2 && (!c.alive || c.tag !== 'log')) continue;
    if (c.t !== 2 && c.t !== 3) continue;
    const s = topSurfaceAt(c.tris, x, z);
    if (s && s.y <= lim && (!best || s.y > best.y)) best = s;
  }
  return best;
}

// Height-aware ground for the player. A plain groundAt() returns the highest
// floor under a point, which would teleport a player standing under an upper
// floor up onto it. playerGroundAt() only considers regions whose top is
// within one step-over above the feet: higher floors are ceilings (walked
// under), lower ones are still solid ground (step down onto them).
function playerGroundAt(x, z, feetY) {
  let h = sampleTerrain(x, z);
  const lim = feetY + STEP_OVER + 1e-3;
  for (const f of floorRegions) {
    if (f.top > lim) continue;
    if (floorRegionContains(f, x, z)) h = Math.max(h, f.top);
  }
  const organic = organicSurfaceAt(x, z, feetY);
  if (organic && organic.y > h) h = organic.y;
  const prop = propSurfaceAt(x, z, feetY);
  if (prop !== null && prop > h) h = prop;
  return h;
}

// ---- Solid prop tops: harvestable nodes and clay furnaces are jumpable ----
// Their collision follows the visible rounded silhouette instead of an
// infinitely tall cylinder. Support height is sampled at the closest part of
// the closest point of the foot disc toward the prop (the highest real surface
// underfoot), with a forgiving overhang so the rounded crown of a kiln or a
// lumpy ore top is practical to jump onto. The overhang is a local foot-disc
// reach only: it must never turn into a platform around a distant prop.
const FURNACE_FOOT_OVERHANG = PLAYER_RADIUS * 1.1;
const NODE_FOOT_OVERHANG = PLAYER_RADIUS * 1.0;

// Highest point of a lathe-shaped radial solid at horizontal radius `rho`
// from its axis. `profile` is bottom-to-top [{ y: absoluteY, r }]. The crown
// is capped at c.topY (the furnace's recorded 1.405 m height).
function radialProfileTopAt(c, rho) {
  const P = c.radialProfile;
  if (!P || P.length < 2) return null;
  for (let i = P.length - 1; i > 0; i--) {
    const a = P[i - 1], b = P[i];
    if (rho > Math.max(a.r, b.r) + 1e-9) continue;
    if (rho <= Math.min(a.r, b.r) + 1e-9) return b.y;
    if (Math.abs(b.r - a.r) < 1e-9) continue;
    const t = (rho - a.r) / (b.r - a.r);
    return a.y + (b.y - a.y) * t;
  }
  return null;
}

// Largest radius of a radial solid across the vertical band the player's
// body spans. This makes the sides bulbous where the pot belly is, narrower
// at the neck/crown, and lets the feet clear the top before moving inward.
function radialProfileBandRadius(c, yLo, yHi) {
  const P = c.radialProfile;
  if (!P || P.length < 2) return 0;
  const lo = Math.max(yLo, c.baseY), hi = Math.min(yHi, c.topY);
  if (hi < c.baseY || lo > c.topY) return 0;
  let rMax = 0;
  for (let i = 1; i < P.length; i++) {
    const a = P[i - 1], b = P[i];
    if (Math.max(a.y, b.y) < lo || Math.min(a.y, b.y) > hi) continue;
    const yA = Math.max(a.y, lo), yB = Math.min(b.y, hi);
    if (b.y - a.y < 1e-9) { rMax = Math.max(rMax, a.r); continue; }
    for (const y of [yA, yB]) {
      const t = (y - a.y) / (b.y - a.y);
      rMax = Math.max(rMax, a.r + (b.r - a.r) * t);
    }
  }
  return rMax;
}

// Standable height of a prop under the player's foot disc, or null when the
// feet do not overlap it. Furnaces use their exported lathe silhouette;
// resource nodes use the very triangles rendered for that lumpy ore boulder
// (the same exact-surface query boulders/logs already use for walking on top).
function propTopSupportAt(c, x, z) {
  if (!c || (!c.furnace && !c.resource)) return null;
  const dx = x - c.x, dz = z - c.z, rho = Math.hypot(dx, dz);
  const overhang = c.furnace ? FURNACE_FOOT_OVERHANG : NODE_FOOT_OVERHANG;
  let top = null;
  if (c.radialProfile) {
    top = radialProfileTopAt(c, Math.max(0, rho - overhang));
  } else if (c.tris) {
    // Sample the closest point of the foot disc to the prop: step exactly
    // `overhang` metres from the player toward the node centre (or the centre
    // itself when already inside that radius). Do NOT multiply dx by
    // (rho-overhang)/rho: that collapses every point to the node centre and
    // gives the node an infinite-radius invisible platform around it.
    const k = rho > overhang ? overhang / rho : 1;
    const s = topSurfaceAt(c.tris, x - dx * k, z - dz * k);
    top = s ? s.y : null;
  }
  if (top === null || !Number.isFinite(top)) return null;
  // The low skirt at ground level is not a standable step; it belongs to the
  // side profile. This keeps walking into a furnace/ore blocking as a wall.
  if (top < c.baseY + STEP_OVER - 1e-3) return null;
  return top;
}

function propSurfaceAt(x, z, feetY) {
  const lim = feetY + STEP_OVER + 1e-3;
  let best = null;
  for (const c of nearbyColliders(x, z)) {
    if (!c.furnace && !c.resource) continue;
    const s = propTopSupportAt(c, x, z);
    if (s === null || s > lim) continue;
    if (best === null || s > best) best = s;
  }
  return best;
}
const floorRegions = [];

function cabinClears(x, z) {
  const dx = x - cabin.x, dz = z - cabin.z;
  return dx * dx + dz * dz < 900; // scenery keeps off the cabin's clearing
}

const cabin = (() => {
  // --- Site: near spawn, on grass, with a walkable approach ---
  // The doorway faces downhill, so the platform necessarily sits a step above
  // the ground in front of it. Score each candidate by that actual step-up
  // (measured at the bottom stoop) instead of by raw flatness, relaxing the
  // gate in three passes so a buildable spot is always found if one exists.
  let site = null;
  for (let pass = 0; pass < 3 && !site; pass++) {
    const stepMax = pass === 0 ? 0.9 : pass === 1 ? 1.5 : Infinity;
    for (let r = 24; r <= 96 && !site; r += 12) {
      for (let i = 0; i < 32 && !site; i++) {
        const a = (i / 32) * Math.PI * 2;
        const cx = SPAWN[0] + Math.cos(a) * r, cz = SPAWN[2] + Math.sin(a) * r;
        if (sampleTerrain(cx, cz) < 12) continue; // not open grassland
        const e = 4;
        const gx = (sampleTerrain(cx + e, cz) - sampleTerrain(cx - e, cz)) / (2 * e);
        const gz = (sampleTerrain(cx, cz + e) - sampleTerrain(cx, cz - e)) / (2 * e);
        if (Math.hypot(gx, gz) > 1.2) continue; // too steep to build on
        // Platform top for this candidate, then the step-up at the stoop end.
        const yawS = Math.atan2(gx, gz);
        const csS = Math.cos(yawS), snS = Math.sin(yawS);
        let maxS = -Infinity;
        for (let ix = -9; ix <= 9; ix++) {
          for (let iz = -8; iz <= 8; iz++) {
            const lx = ix * 0.75, lz = iz * 0.75;
            maxS = Math.max(maxS, sampleTerrain(cx + lx * csS + lz * snS, cz - lx * snS + lz * csS));
          }
        }
        const step = (maxS + 0.35) + 0.06 - sampleTerrain(cx - snS * 7, cz - csS * 7);
        if (step > stepMax) continue;
        site = { x: cx, z: cz, gx, gz };
      }
    }
  }
  if (!site) site = { x: SPAWN[0] + 24, z: SPAWN[2], gx: 0, gz: 1 };

  // Doorway faces the steepest downhill: the approach side gets the gentlest
  // grade and the platform step stays small.
  const yaw = Math.atan2(site.gx, site.gz);
  const cs = Math.cos(yaw), sn = Math.sin(yaw);
  const toWorld = (lx, lz) => [site.x + lx * cs + lz * sn, site.z - lx * sn + lz * cs];
  const boxCol = (lx, lz, hx, hz) => {
    const [wx, wz] = toWorld(lx, lz);
    colliders.push({ t: 4, x: wx, z: wz, cs, sn, hx, hz });
  };
  const circleCol = (lx, lz, r) => {
    const [wx, wz] = toWorld(lx, lz);
    colliders.push({ t: 0, x: wx, z: wz, r });
  };

  // --- Dimensions (local frame) ---
  const W = 9, D = 7;                    // cabin footprint
  const LR = 0.26, LGAP = 0.52, NC = 5;  // log radius, course gap, courses
  const WALL_X = W / 2 - LR, WALL_Z = D / 2 - LR;
  const LOG_L = W + 2 * LR, SIDE_L = D + 2 * LR;
  const EAVE = 0.06 + LR + (NC - 1) * LGAP + LR; // 2.66
  const RISE = 2.2, OVER = 0.8, RIDGE = EAVE + RISE;
  const DOOR_W = 1.8, DOOR_TOP = 2.14;   // doorway width / height
  const FX = W / 2 + LR + 0.25, FZ = D / 2 + LR + 0.25; // foundation halves

  // --- Foundation: box sunk into the slope, top = flat platform ---
  let minH = Infinity, maxH = -Infinity;
  for (let ix = -9; ix <= 9; ix++) {
    for (let iz = -8; iz <= 8; iz++) {
      const h = sampleTerrain(...toWorld(ix * 0.75, iz * 0.75));
      minH = Math.min(minH, h); maxH = Math.max(maxH, h);
    }
  }
  const PLAT = maxH + 0.35; // platform top (world Y)
  const foundBot = minH - PLAT - 0.6; // box bottom, always under ground

  const cabinG = new THREE.Group();
  cabinG.position.set(site.x, PLAT, site.z);
  cabinG.rotation.y = yaw;
  scene.add(cabinG);

  // --- Materials ---
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x7d7a72, roughness: 1 });
  const logA = new THREE.MeshStandardMaterial({ color: 0x8a6a48, roughness: 1 });
  const logB = new THREE.MeshStandardMaterial({ color: 0x77593c, roughness: 1 });
  const plankMat = new THREE.MeshStandardMaterial({ color: 0x9a7b52, roughness: 1 });
  const plankDark = new THREE.MeshStandardMaterial({ color: 0x8a6d47, roughness: 1 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x5d4630, roughness: 1 });
  const shingleA = new THREE.MeshStandardMaterial({ color: 0x6b5440, roughness: 1 });
  const shingleB = new THREE.MeshStandardMaterial({ color: 0x523c28, roughness: 1 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1c150f, roughness: 1 });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0xbfd8e8, roughness: 0.15, metalness: 0.1,
    transparent: true, opacity: 0.32, side: THREE.DoubleSide
  });
  const tableMat = new THREE.MeshStandardMaterial({ color: 0x7a5c3a, roughness: 1 });
  for (const m of [stoneMat, logA, logB, plankMat, plankDark, roofMat, shingleA, shingleB, darkMat, tableMat]) capFog(m);

  // --- Foundation + entry stair ---
  // The foundation is a box sunk into the slope with a flat platform on top.
  // On the door side a stone stair is generated so it descends from the platform
  // edge until it meets the natural ground, so the entry is always reachable on
  // foot however steep the terrain is. Each tread top is registered as a floor
  // region and rises stay within the walkable snap distance.
  const found = new THREE.Mesh(new THREE.BoxGeometry(2 * FX, -foundBot, 2 * FZ), stoneMat);
  found.position.set(0, foundBot / 2, 0);
  cabinG.add(found);
  const capStone = new THREE.Mesh(new THREE.BoxGeometry(2 * FX + 0.16, 0.14, 2 * FZ + 0.16), stoneMat);
  capStone.position.set(0, -0.07, 0);
  cabinG.add(capStone);
  floorRegions.push({ cx: site.x, cz: site.z, cs, sn, ox: 0, oz: 0, hx: FX, hz: FZ, top: PLAT + 0.06 });

  const ST_RISE = 0.30, ST_DEPTH = 0.42, ST_HW = 1.2; // tread rise, depth, half-width
  const stairs = [];
  for (let i = 1; i <= 40; i++) {
    const top = -0.10 - (i - 1) * ST_RISE; // local Y; the group sits at PLAT
    const zc = -(FZ + ST_DEPTH / 2 + (i - 1) * ST_DEPTH);
    const t = sampleTerrain(...toWorld(0, zc));
    if (i > 1 && PLAT + top - t <= 0.30) break; // ground reached: stop the stair
    stairs.push({ top, zc, t });
  }
  // Land the bottom tread on the ground, then normalize rises upward so every
  // step stays within the snap distance.
  const lastStep = stairs[stairs.length - 1];
  lastStep.top = lastStep.t - PLAT + 0.30;
  for (let j = stairs.length - 2; j >= 0; j--) {
    stairs[j].top = Math.min(stairs[j].top, stairs[j + 1].top + 0.55);
  }
  for (const s of stairs) {
    const bot = Math.min(s.t - 0.4, foundBot); // embed each tread in the ground
    const m = new THREE.Mesh(new THREE.BoxGeometry(2 * ST_HW, s.top - bot, ST_DEPTH), stoneMat);
    m.position.set(0, (s.top + bot) / 2, s.zc);
    cabinG.add(m);
    floorRegions.push({ cx: site.x, cz: site.z, cs, sn, ox: 0, oz: s.zc, hx: ST_HW, hz: ST_DEPTH / 2, top: PLAT + s.top });
  }

  // --- Log walls ---
  const logGeo = new THREE.CylinderGeometry(LR, LR, 1, 7);
  const addLog = (mat, len, axis, x, y, z) => {
    const m = new THREE.Mesh(logGeo, mat);
    m.scale.set(1, len, 1);
    if (axis === 'x') m.rotation.z = Math.PI / 2; else m.rotation.x = Math.PI / 2;
    m.position.set(x, y, z);
    cabinG.add(m);
  };
  for (let i = 0; i < NC; i++) {
    const y = 0.06 + LR + i * LGAP;
    const mat = i % 2 ? logB : logA;
    // Front wall (-Z): the doorway cuts the lower courses, the top course
    // spans the opening as a lintel.
    if (i * LGAP + 2 * LR <= DOOR_TOP) {
      const segL = LOG_L / 2 - DOOR_W / 2;
      const cx = DOOR_W / 2 + segL / 2;
      addLog(mat, segL, 'x', -cx, y, -WALL_Z);
      addLog(mat, segL, 'x', cx, y, -WALL_Z);
      boxCol(-(DOOR_W / 2 + segL / 2), -WALL_Z, segL / 2, LR + 0.05);
      boxCol(DOOR_W / 2 + segL / 2, -WALL_Z, segL / 2, LR + 0.05);
    } else {
      addLog(mat, LOG_L, 'x', 0, y, -WALL_Z);
    }
    // Back wall (+Z), continuous.
    addLog(mat, LOG_L, 'x', 0, y, WALL_Z);
    boxCol(0, WALL_Z, LOG_L / 2, LR + 0.05);
    // Side walls. The window opening cuts courses 1-3 of the +X wall.
    addLog(mat, SIDE_L, 'z', -WALL_X, y, 0);
    boxCol(-WALL_X, 0, LR + 0.05, SIDE_L / 2);
    const winCut = i >= 1 && i <= 3;
    if (winCut) {
      const segL = SIDE_L / 2 - 0.6;
      const cz = 0.6 + segL / 2;
      addLog(mat, segL, 'z', WALL_X, y, -cz);
      addLog(mat, segL, 'z', WALL_X, y, cz);
    } else {
      addLog(mat, SIDE_L, 'z', WALL_X, y, 0);
    }
    boxCol(WALL_X, 0, LR + 0.05, SIDE_L / 2);
  }

  // --- Window on the +X wall: frame, muntins, glass ---
  const WIN_CY = 1.36, WIN_H = 1.56;
  const frameMat = plankDark;
  const addBox = (mat, w, h, d, x, y, z) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    cabinG.add(m);
  };
  addBox(frameMat, 0.1, 0.1, 1.44, 4.55, WIN_CY + WIN_H / 2 + 0.05, 0);
  addBox(frameMat, 0.1, 0.1, 1.44, 4.55, WIN_CY - WIN_H / 2 - 0.05, 0);
  addBox(frameMat, 0.1, WIN_H + 0.2, 0.1, 4.55, WIN_CY, -0.65);
  addBox(frameMat, 0.1, WIN_H + 0.2, 0.1, 4.55, WIN_CY, 0.65);
  addBox(frameMat, 0.06, WIN_H, 0.06, 4.56, WIN_CY, 0);
  addBox(frameMat, 0.06, 0.06, 1.2, 4.56, WIN_CY, 0);
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(1.2, WIN_H), glassMat);
  glass.rotation.y = Math.PI / 2;
  glass.position.set(4.54, WIN_CY, 0);
  cabinG.add(glass);

  // --- Gable roof: two slabs + shingle courses + ridge cap ---
  const SL = Math.hypot(D / 2 + OVER, RISE);
  const ang = Math.atan2(RISE, D / 2 + OVER);
  const slabGeo = new THREE.BoxGeometry(W + 1.6, 0.18, SL);
  const stripGeo = new THREE.BoxGeometry(W + 1.6, 0.05, 0.72);
  for (const s of [1, -1]) {
    const g = new THREE.Group();
    g.position.set(0, RIDGE - (SL / 2) * Math.sin(ang), s * (SL / 2) * Math.cos(ang));
    g.rotation.x = s * ang;
    g.add(new THREE.Mesh(slabGeo, roofMat));
    for (let k = 0; k < 6; k++) {
      const strip = new THREE.Mesh(stripGeo, k % 2 ? shingleB : shingleA);
      strip.position.set(0, 0.115, -2.1 + k * 0.84);
      g.add(strip);
    }
    cabinG.add(g);
  }
  addBox(roofMat, W + 1.7, 0.16, 0.55, 0, RIDGE + 0.12, 0);

  // Gable infills closing the triangle between the slabs at each end.
  const gShape = new THREE.Shape();
  gShape.moveTo(-D / 2, EAVE - 0.25);
  gShape.lineTo(D / 2, EAVE - 0.25);
  gShape.lineTo(0, RIDGE + 0.02);
  gShape.closePath();
  const gGeo = new THREE.ExtrudeGeometry(gShape, { depth: 0.24, bevelEnabled: false });
  for (const s of [1, -1]) {
    const g = new THREE.Mesh(gGeo, plankMat);
    g.rotation.y = s * Math.PI / 2;
    g.position.set(s * (W / 2 - 0.02), 0, 0);
    cabinG.add(g);
  }

  // --- Fireplace on the -X wall: hearth, mass, firebox, chimney ---
  addBox(stoneMat, 1.3, 0.14, 2.3, -3.45, 0.07, -1.1);       // hearth
  addBox(stoneMat, 0.9, 1.0, 1.9, -3.55, 0.64, -1.1);        // mass
  addBox(darkMat, 0.3, 0.5, 0.85, -3.02, 0.45, -1.1);        // firebox mouth
  const logGeoS = new THREE.CylinderGeometry(0.05, 0.05, 1, 5);
  for (let k = 0; k < 2; k++) {
    const l = new THREE.Mesh(logGeoS, logB);
    l.rotation.x = Math.PI / 2;
    l.scale.set(1, 0.55, 1);
    l.position.set(-2.88 + k * 0.16, 0.19, -1.1 + (k - 0.5) * 0.3);
    cabinG.add(l);
  }
  addBox(stoneMat, 0.55, 4.42, 0.55, -3.55, 3.35, -1.1);     // chimney
  addBox(plankDark, 0.78, 0.14, 0.78, -3.55, 5.63, -1.1);    // chimney cap
  boxCol(-3.55, -1.1, 0.45, 0.95);

  // --- Interior: plank floor, table, stools, shelf ---
  addBox(plankMat, 8.0, 0.06, 7.0, 0, 0.03, 0);
  addBox(tableMat, 2.0, 0.09, 0.95, 1.9, 0.805, 1.7);
  for (const [lx, lz] of [[-0.85, -0.35], [0.85, -0.35], [-0.85, 0.35], [0.85, 0.35]]) {
    addBox(tableMat, 0.09, 0.7, 0.09, 1.9 + lx, 0.41, 1.7 + lz);
  }
  boxCol(1.9, 1.7, 1.0, 0.48);
  const stoolGeo = new THREE.CylinderGeometry(0.22, 0.26, 0.45, 7);
  for (const [sx, sz] of [[1.9, 2.6], [2.9, 0.9]]) {
    const st = new THREE.Mesh(stoolGeo, tableMat);
    st.position.set(sx, 0.285, sz);
    cabinG.add(st);
    circleCol(sx, sz, 0.26);
  }
  addBox(plankMat, 1.8, 0.06, 0.34, -1.6, 1.72, 2.8);
  for (const lx of [-2.35, -0.85]) addBox(plankDark, 0.07, 0.18, 0.28, lx, 1.6, 2.82);

  // --- Warm firelight ---
  const fireLight = new THREE.PointLight(0xff9a4a, 2.4, 9, 1.8);
  fireLight.position.set(-2.7, 0.8, -1.1);
  cabinG.add(fireLight);

  return { group: cabinG, x: site.x, z: site.z, yaw, cs, sn, plat: PLAT, fireLight };
})();

const treeRng = mulberry32(20251210);
{
  // Lattice spacing comes straight from the peak density: where the zone
  // weights sum to 1, one tree per TREE_MAX_DENSITY m^2. A Bernoulli draw
  // against the weights' total then lets density roll off to zero gradually
  // instead of cutting off at a boundary.
  const spacing = Math.sqrt(1 / TREE_MAX_DENSITY);
  treeDebug = { spacing, maskLo, maskHi };
  const spMatrices = [[], [], [], []]; // one instance-slot list per species
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const eul = new THREE.Euler();
  const v3 = new THREE.Vector3();
  for (let x = -PR; x <= PR; x += spacing) {
    for (let z = -PR; z <= PR; z += spacing) {
      const px = x + (treeRng() - 0.5) * 0.8 * spacing;
      const pz = z + (treeRng() - 0.5) * 0.8 * spacing;
      if (cabinClears(px, pz)) continue; // keep the cabin's clearing open
      const g = treeEligibility(px, pz);
      if (treeRng() >= g) continue; // not grass or thin at the edge
      // Zone weights decide what grows here: pine owns the forest mask,
      // birch the open ground beside it, maple its own groves, spruce the
      // deepest forest. A cell too thin for any of them stays clear.
      const pm = gridAt(pMask, px, pz);
      const w = [pm, (1 - pm) * gridAt(pBirch, px, pz) * 1.2, gridAt(pMaple, px, pz) * 0.8, pm * pm];
      const tot = w[0] + w[1] + w[2] + w[3];
      if (tot <= 0.02) continue;
      let r = treeRng() * tot, sp = 3;
      for (let i = 0; i < 4; i++) { r -= w[i]; if (r <= 0) { sp = i; break; } }
      const S = SPECIES[sp];
      const sc = (S.scale[0] + treeRng() * (S.scale[1] - S.scale[0])) * TREE_SCALE; // slight size variation
      const ty = sampleTerrain(px, pz) - 1.0;
      eul.set((treeRng() - 0.5) * 0.1, treeRng() * Math.PI * 2, (treeRng() - 0.5) * 0.1);
      m4.compose(
        v3.set(px, ty, pz),
        q.setFromEuler(eul),
        v3.clone().set(sc, sc, sc)
      );
      spMatrices[sp].push(m4.clone());
      // Chop state travels with the instance: health, fall animation, decals.
      const col = { t: 0, x: px, z: pz, r: 0.3 * sc };
      col.topY = ty + 12 * sc; // arrow-flight bound (canopy top is below this)
      colliders.push(col);
      trees.push({
        sp,
        index: spMatrices[sp].length - 1,
        matrix0: m4.clone(),
        matrix: m4.clone(),
        base: new THREE.Vector3(px, ty, pz),
        scale: sc,
        // Pivot sits above the buried trunk base so a felled trunk lies with
        // its underside resting on the ground instead of half in it.
        pivot: new THREE.Vector3(px, ty + 1.0 + S.trunkRB * sc, pz),
        health: CHOP_HITS,
        state: 'alive',
        fall: null,
        fallDir: new THREE.Vector3(1, 0, 0),
        axis: new THREE.Vector3(0, 0, 1),
        decals: [],
        col,
        mesh: null, canopyMesh: null, inst: 0, bbInst: spMatrices[sp].length - 1, bbMesh: null,
      });
    }
  }
  treeCount = trees.length;
  for (let i = 0; i < trees.length; i++) trees[i].netIndex = i;
  // Debug sample: trees well inside the island, spread across the whole
  // forest so inspection scripts can find canopy without guessing.
  const inside = trees.filter(
    (t) => Math.hypot(t.base.x, t.base.z) < ISLAND_RADIUS - 400
  );
  treePositions = Array.from({ length: 64 }, (_, i) => {
    const t = inside[Math.floor((i * inside.length) / 64)];
    return { x: t.base.x, y: t.base.y, z: t.base.z };
  });

  // One InstancedMesh pair per species: the whole forest still costs two
  // draws per species, and each species keeps its own materials so the
  // billboard shader patch below binds per species.
  for (let sp = 0; sp < SPECIES.length; sp++) {
    const S = SPECIES[sp];
    const list = spMatrices[sp];
    if (!list.length) continue;
    S.trunkTex = makeBarkTexture(S.id);
    S.canopyTex = makeLeafTexture(S.id);
    S.trunkMat = new THREE.MeshStandardMaterial({ map: S.trunkTex, color: 0xffffff, roughness: 0.94, metalness: 0, bumpMap: S.trunkTex, bumpScale: 0.035 });
    S.canopyMat = new THREE.MeshStandardMaterial({ map: S.canopyTex, color: 0xffffff, roughness: 0.88, metalness: 0 });
    capFog(S.trunkMat);
    capFog(S.canopyMat);
    S.trunkMesh = new THREE.InstancedMesh(S.trunk, S.trunkMat, list.length + DYNAMIC_TREE_SLOTS);
    S.canopyMesh = new THREE.InstancedMesh(S.canopy, S.canopyMat, list.length + DYNAMIC_TREE_SLOTS);
    S.baseTreeCount = list.length; S.nextTreeSlot = list.length;
    S.trunkMesh.name = 'tree_' + S.id + '_trunk_3d';
    S.canopyMesh.name = 'tree_' + S.id + '_canopy_3d';
    for (let i = 0; i < list.length; i++) {
      S.trunkMesh.setMatrixAt(i, list[i]);
      S.canopyMesh.setMatrixAt(i, list[i]);
    }
    const hiddenSlot = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = list.length; i < list.length + DYNAMIC_TREE_SLOTS; i++) { S.trunkMesh.setMatrixAt(i, hiddenSlot); S.canopyMesh.setMatrixAt(i, hiddenSlot); }
    S.trunkMesh.instanceMatrix.needsUpdate = true;
    S.canopyMesh.instanceMatrix.needsUpdate = true;
    // Instance transforms cover the whole island; per-mesh bounds would cull
    // the forest when the camera looks away from the model's local origin.
    S.trunkMesh.frustumCulled = false;
    S.canopyMesh.frustumCulled = false;
    scene.add(S.trunkMesh, S.canopyMesh);
  }
  // Wire each tree to its species' meshes so the shared fall/decay code can
  // write the right instance slots without knowing the species.
  for (const t of trees) {
    const S = SPECIES[t.sp];
    S.trees.push(t);
    t.mesh = S.trunkMesh;
    t.canopyMesh = S.canopyMesh;
    t.inst = t.index;
    t.bbInst = t.index;
  }

  // ---------------- Tree billboards (distance LOD) ----------------
  // Past BILLBOARD_DIST the camera swaps each tree's 3D geometry for a flat,
  // camera-facing sprite. The sprite is not an approximation: the real tree
  // model is rendered once into a render target with the same lights and
  // materials, so the silhouette, shading and fog match the 3D mesh as
  // closely as a flat image can. The swap happens entirely on the GPU —
  // every tree mesh's vertex shader compares its instance origin to the
  // camera and either draws or collapses onto a single point (zero-area
  // triangles rasterize nothing), so walking costs no CPU bookkeeping.

  // Bake the sprite: an orthographic, straight-on view of one tree of the
  // given species, framed to the model bounds plus a margin. The render
  // target aspect matches the framing exactly so the quad below maps the
  // sprite 1:1. Render targets store linear data in r160, which lines the
  // bake up colorimetrically with the final sRGB screen output.
  const bakeTreeSprite = (S) => {
    const frameW = S.sprW; // actual bounds of the upgraded model, with margin
    const RT_W = 256;
    const RT_H = Math.max(64, Math.round(RT_W * S.sprH / frameW));

    const rt = new THREE.WebGLRenderTarget(RT_W, RT_H, { generateMipmaps: true });
    rt.texture.magFilter = THREE.LinearFilter;
    rt.texture.minFilter = THREE.LinearMipmapLinearFilter;

    const bakeScene = new THREE.Scene();
    const bakeHemi = new THREE.HemisphereLight(0xcfe5ff, 0x8f7a5a, 1.1);
    const bakeSun = new THREE.DirectionalLight(0xfff1d6, 2.4);
    bakeSun.position.set(120, 180, 60);
    bakeScene.add(bakeHemi, bakeSun);
    const bakeTrunk = new THREE.Mesh(S.trunk, new THREE.MeshStandardMaterial({ map: S.trunkTex, color: 0xffffff, roughness: 0.94, metalness: 0 }));
    const bakeCanopy = new THREE.Mesh(S.canopy, new THREE.MeshStandardMaterial({ map: S.canopyTex, color: 0xffffff, roughness: 0.88, metalness: 0 }));
    bakeScene.add(bakeTrunk, bakeCanopy);

    const bakeCam = new THREE.OrthographicCamera(-frameW / 2, frameW / 2, S.sprH / 2, -S.sprH / 2, 0.1, 100);
    bakeCam.position.set(0, S.sprH / 2, 30); // center the frame on the model, which grows from y = 0

    const savedColor = renderer.getClearColor(new THREE.Color());
    const savedAlpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0); // transparent background: only the tree gets pixels
    renderer.setRenderTarget(rt);
    renderer.render(bakeScene, bakeCam);
    renderer.setRenderTarget(null);
    renderer.setClearColor(savedColor, savedAlpha);

    return { texture: rt.texture, frameW };
  };

  // Swap rule, baked into each vertex shader:
  //   3D meshes -> draw while the instance is within BILLBOARD_DIST
  //   billboard -> draw while the instance is beyond BILLBOARD_DIST
  // Collapsing gl_Position onto one point makes a triangle rasterize to
  // nothing, which hides instances without any CPU-side culling.
  const D = BILLBOARD_DIST.toFixed(1);
  const collapse3D = `vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
	mvPosition = instanceMatrix * mvPosition;
	vec3 wOrigin = ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
	if ( distance( wOrigin, cameraPosition ) > ${D} ) {
		gl_Position = vec4( 0.0, 0.0, 0.0, 1.0 );
	} else {
		mvPosition = modelViewMatrix * mvPosition;
		gl_Position = projectionMatrix * mvPosition;
	}
#else
	mvPosition = modelViewMatrix * mvPosition;
	gl_Position = projectionMatrix * mvPosition;
#endif`;

  const collapseBB = `vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
	mvPosition = instanceMatrix * mvPosition;
	// Instance translation (rotation was stripped): the world-space tree
	// base, and the scaled quad offset mvPosition was built from.
	vec3 iTr = ( instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
	vec3 wOrigin = ( modelMatrix * vec4( iTr, 1.0 ) ).xyz;
	vec3 off = mvPosition.xyz - iTr;
	vec3 toCam = cameraPosition - wOrigin;
	if ( length( toCam ) <= ${D} ) {
		gl_Position = vec4( 0.0, 0.0, 0.0, 1.0 );
	} else {
		// Cylindrical billboard: yaw the quad toward the camera, but keep its
		// vertical axis locked to world up so it stays upright when the
		// player looks up or down at it (trees are vertical, so this also
		// matches the trunk angle).
		vec3 fwd = toCam / max( length( toCam ), 1e-4 );
		vec3 rightv = cross( vec3( 0.0, 1.0, 0.0 ), fwd );
		if ( length( rightv ) < 1e-5 ) rightv = vec3( 1.0, 0.0, 0.0 );
		rightv = normalize( rightv );
		vec3 upv = vec3( 0.0, 1.0, 0.0 );
		mvPosition = viewMatrix * vec4( wOrigin + rightv * off.x + upv * off.y, 1.0 );
		gl_Position = projectionMatrix * mvPosition;
	}
#else
	mvPosition = modelViewMatrix * mvPosition;
	gl_Position = projectionMatrix * mvPosition;
#endif`;

  const patchProjectVertex = (material, chunk) => {
    const prevCompile = material.onBeforeCompile;
    material.onBeforeCompile = (shader) => {
      if (prevCompile) prevCompile(shader);
      shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', chunk);
    };
  };

  // One billboard mesh per species, baked from that species' own geometry
  // and tinted by its own materials, so the swap rule below patches every
  // species' shaders.
  for (const S of SPECIES) {
    if (!S.trunkMesh) continue;
    const sprite = bakeTreeSprite(S);

    // The quad grows upward from the tree base, matching the sprite framing;
    // per-instance scales turn it into world-size trees. Rotation is stripped
    // from the copies below because a billboard always faces the camera.
    const bbGeo = new THREE.PlaneGeometry(sprite.frameW, S.sprH);
    bbGeo.translate(0, S.sprH / 2, 0);

    // Opaque alpha cutout rather than blending, so overlapping distant
    // billboards depth-sort correctly like any other opaque geometry.
    const bbMat = new THREE.MeshBasicMaterial({ map: sprite.texture, alphaTest: 0.5 });
    capFog(bbMat);

    patchProjectVertex(S.trunkMat, collapse3D);
    patchProjectVertex(S.canopyMat, collapse3D);
    patchProjectVertex(bbMat, collapseBB);

    const billboardMesh = new THREE.InstancedMesh(bbGeo, bbMat, S.trees.length + DYNAMIC_TREE_SLOTS);
    {
      const p = new THREE.Vector3();
      const s = new THREE.Vector3();
      const noRot = new THREE.Quaternion(); // identity: billboards never tilt
      const m4 = new THREE.Matrix4();
      for (let i = 0; i < S.trees.length; i++) {
        S.trees[i].matrix0.decompose(p, q, s);
        billboardMesh.setMatrixAt(i, m4.compose(p, noRot, s));
      }
      const hiddenBB = new THREE.Matrix4().makeScale(0, 0, 0);
      for (let i = S.trees.length; i < S.trees.length + DYNAMIC_TREE_SLOTS; i++) billboardMesh.setMatrixAt(i, hiddenBB);
      billboardMesh.instanceMatrix.needsUpdate = true;
    }
    billboardMesh.frustumCulled = false;
    billboardMesh.name = 'tree_' + S.id + '_billboard';
    scene.add(billboardMesh);
    S.bbMesh = billboardMesh;
    treeBillboards.push(billboardMesh);
    for (const t of S.trees) t.bbMesh = billboardMesh;
  }
}

// Read-only summary of the upgraded tree models / their surface maps, for
// inspection from browser probes (the live objects remain on scene + SPECIES).
const treeModelAPI = {
  get species() {
    return SPECIES.map((S) => ({
      id: S.id, trees: S.trees.length, trunkColor: S.trunkColor, canopyColor: S.canopyColor,
      trunkTriangles: S.triangles.trunk, canopyTriangles: S.triangles.canopy, totalTriangles: S.triangles.trunk + S.triangles.canopy,
      trunkVertices: S.trunk.attributes.position.count, canopyVertices: S.canopy.attributes.position.count,
      trunkHasUv: !!S.trunk.attributes.uv, canopyHasUv: !!S.canopy.attributes.uv,
      trunkHasTexture: !!(S.trunkMat && S.trunkMat.map), canopyHasTexture: !!(S.canopyMat && S.canopyMat.map),
      trunkHasBumpMap: !!(S.trunkMat && S.trunkMat.bumpMap), trunkRoughness: S.trunkMat && S.trunkMat.roughness, canopyRoughness: S.canopyMat && S.canopyMat.roughness,
      trunkMaterial: S.trunkMat && S.trunkMat.type, canopyMaterial: S.canopyMat && S.canopyMat.type,
      trunkInScene: !!(S.trunkMesh && S.trunkMesh.parent), canopyInScene: !!(S.canopyMesh && S.canopyMesh.parent),
      trunkName: S.trunkMesh && S.trunkMesh.name, canopyName: S.canopyMesh && S.canopyMesh.name, billboardName: S.bbMesh && S.bbMesh.name,
      trunkInstances: S.trunkMesh && S.trunkMesh.count, canopyInstances: S.canopyMesh && S.canopyMesh.count, billboardInstances: S.bbMesh && S.bbMesh.count,
      billboardHasMap: !!(S.bbMesh && S.bbMesh.material.map), spriteHeight: S.sprH, spriteWidth: S.sprW,
    }));
  },
  get maps() {
    return SPECIES.map((S) => ({
      id: S.id,
      trunk: S.trunkTex ? { width: S.trunkTex.image.width, height: S.trunkTex.image.height, uuid: S.trunkTex.uuid, colorSpace: S.trunkTex.colorSpace, canvas: S.trunkTex.image } : null,
      canopy: S.canopyTex ? { width: S.canopyTex.image.width, height: S.canopyTex.image.height, uuid: S.canopyTex.uuid, colorSpace: S.canopyTex.colorSpace, canvas: S.canopyTex.image } : null,
    }));
  },
};

// ---------------- Ground foliage: bush / fern / tall grass ----------------
// Three foliage types, each with three distinct hand-built low-poly variants
// (different silhouettes and sizes). Like the trees they are instanced, and
// every variant has a baked camera-facing billboard LOD that takes over at the
// exact same BILLBOARD_DIST as trees do (the swap lives in the vertex shader).
const foliageEntries = []; // { type, variant, x, y, z, scale, yaw }
const foliageVariants = [];
const foliageLODGroups = []; // low-end camera-distance compaction groups (static scatter)
const FOLIAGE_TYPES = ['bush', 'fern', 'tall_grass'];
// Low-end forest/foliage LOD bookkeeping. High quality keeps every instance
// alive in its InstancedMesh and relies on the original GPU vertex-shader LOD;
// low-end instead compacts the mesh count to just the nearby instances so the
// GPU never transforms all ~73k far vertices. See updateLowEndTreeFoliageLOD.
const lowEndForest = {
  enabled: DUST_QUALITY.lowEnd, dirty: true, hasCenter: false, lastX: 0, lastZ: 0,
  nearDist: 0, rebuilds: 0, treeNear: 0, foliageNear: 0,
};
if (DUST_QUALITY.lowEnd) DUST_QUALITY.forestLOD = lowEndForest;
function markLowEndSceneDirty() { lowEndForest.dirty = true; }

// Thin grass ribbons are double-sided, but a blade is not an opaque two-faced
// solid: flipping its mostly-upward normal on the back face points it into the
// ground (dark hemisphere, almost no sun), which painted every reversed blade
// near-black against the bright lawn. Keep the same sky-biased normal on both
// faces so leaf backs read as soft, sky-lit foliage instead of near-black.
// Marked in GLSL so diagnostics can identify the compiled grass program.
const GRASS_SOFT_NORMAL_BEGIN = THREE.ShaderChunk.normal_fragment_begin.replace(
  'normal *= faceDirection;',
  '// DUST_SOFT_GRASS_NORMALS: both leaf faces keep the sky-biased normal\n\tnormal *= 1.0;'
);
function patchGrassSoftNormals(material, cacheKey) {
  const previous = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (previous) previous(shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', GRASS_SOFT_NORMAL_BEGIN);
  };
  material.customProgramCacheKey = () => cacheKey || 'dust-soft-grass-normals-v1';
  material.userData.softGrassNormals = true;
  return material;
}

{
  const UP = new THREE.Vector3(0, 1, 0);

  // ---- geometry builders ----
  // Bush: clusters of faceted leaf lobes, sculpted per variant by scaling,
  // rotating and overlapping low-poly icosahedra.
  const bushParts = (parts) => mergeParts(parts.map(([sx, sy, sz, x, y, z, rx = 0, ry = 0, rz = 0]) => {
    const g = new THREE.IcosahedronGeometry(1, 0);
    g.scale(sx, sy, sz);
    if (rx) g.rotateX(rx); if (ry) g.rotateY(ry); if (rz) g.rotateZ(rz);
    g.translate(x, y, z);
    return g;
  }));

  // Fern: one arching frond is a thin rachis ribbon plus paired lanceolate
  // pinnae sweeping out to both sides. A rosette of rotated fronds is merged.
  const makeFrondGeometry = ({ reach, rise, tipLift, width, leaflets, segs = 7, rachisW = 0.022 }) => {
    const path = (t) => new THREE.Vector2(reach * t, rise * Math.sin(Math.PI * Math.pow(t, 0.88)) + tipLift * t * t);
    const P3 = (t) => { const p = path(t); return new THREE.Vector3(p.x, p.y, 0); };
    const pos = [];
    const tri = (a, b, c) => pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    for (let k = 0; k < leaflets; k++) {
      const t = 0.14 + 0.80 * (k / (leaflets - 1));
      const P = P3(t);
      const T = P3(Math.min(1, t + 0.004)).sub(P3(Math.max(0, t - 0.004))).normalize();
      const prof = Math.pow(Math.max(0, Math.sin(Math.PI * Math.min(1, Math.max(0, (t - 0.03) / 0.97)))), 0.7);
      for (const side of [-1, 1]) {
        const dir = new THREE.Vector3(T.x * 0.26, T.y * 0.10 - 0.07, side * 0.96).normalize();
        const len = width * prof * (side > 0 ? 1.0 : 0.95);
        const tip = P.clone().addScaledVector(dir, len);
        const mid = P.clone().addScaledVector(dir, len * 0.46);
        // Tilt each pinna out of the horizontal plane (a shallow V that rises
        // away from the rachis) and give it real width so the frond reads as
        // a leafy fern from the side as well as from above, not edge-on lines.
        const perp = new THREE.Vector3().crossVectors(dir, UP).normalize();
        const upish = new THREE.Vector3().crossVectors(perp, dir).normalize();
        const widthDir = perp.multiplyScalar(0.80).addScaledVector(upish, 0.60).normalize();
        const v1 = mid.clone().addScaledVector(widthDir, len * 0.36);
        const v2 = mid.clone().addScaledVector(widthDir, -len * 0.36);
        tri(P, v1, tip); tri(P, tip, v2);
      }
    }
    for (let s = 0; s < segs; s++) {
      const t0 = s / segs, t1 = (s + 1) / segs;
      const P0 = P3(t0), P1 = P3(t1);
      const h0 = rachisW * (1 - t0 * 0.8), h1 = rachisW * (1 - t1 * 0.8);
      const a = P0.clone().setZ(-h0), b = P0.clone().setZ(h0), c = P1.clone().setZ(-h1), d = P1.clone().setZ(h1);
      tri(a, b, c); tri(b, d, c);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    // Sky-biased soft leaf normals instead of the raw ribbon-facing normal.
    // The local +X tilt follows the blade's outward bend after rotateY(angle),
    // matching the short-grass carpet's upward normals. Both sides of every
    // blade then see similar sun/sky light and no back face turns black.
    const softN = new THREE.Vector3(0.22, 0.95, 0.10).normalize();
    const nrm = new Float32Array(pos.length);
    for (let i = 0; i < nrm.length; i += 3) { nrm[i] = softN.x; nrm[i + 1] = softN.y; nrm[i + 2] = softN.z; }
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
    return g;
  };
  const makeFernGeometry = (spec) => {
    const rng = mulberry32(spec.seed);
    const geos = [];
    for (let i = 0; i < spec.fronds; i++) {
      const angle = (i / spec.fronds) * Math.PI * 2 + (rng() - 0.5) * spec.angleJitter;
      const reach = spec.reach[0] + rng() * (spec.reach[1] - spec.reach[0]);
      const rise = spec.rise[0] + rng() * (spec.rise[1] - spec.rise[0]);
      const tipLift = spec.tip[0] + rng() * (spec.tip[1] - spec.tip[0]);
      const width = spec.width[0] + rng() * (spec.width[1] - spec.width[0]);
      const g = makeFrondGeometry({ reach, rise, tipLift, width, leaflets: spec.leaflets, segs: spec.segs || 7 });
      g.rotateY(angle);
      geos.push(g);
    }
    return mergeParts(geos);
  };

  // Tall grass: a blade is a tapered vertical ribbon bending outward along +X.
  // Tufts merge many such blades at radial angles; the tall variant also adds
  // elongated seed-head cones on its tallest stalks.
  const makeBladeGeometry = (h, lean, width, bend = 1.7, segs = 4) => {
    const pos = [];
    const halfW = (t) => Math.max(0.002, width * Math.pow(Math.max(0, 1 - t), 0.72));
    const X = (t) => lean * Math.pow(t, bend), Y = (t) => h * t;
    for (let s = 0; s < segs; s++) {
      const t0 = s / segs, t1 = (s + 1) / segs;
      const x0 = X(t0), y0 = Y(t0), x1 = X(t1), y1 = Y(t1), w0 = halfW(t0), w1 = halfW(t1);
      // two triangles per segment, slightly overlapping the next for a clean taper
      pos.push(x0, y0, -w0, x0, y0, w0, x1, y1, -w1);
      pos.push(x0, y0, w0, x1, y1, w1, x1, y1, -w1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return g;
  };
  const makeGrassGeometry = (spec) => {
    const rng = mulberry32(spec.seed);
    const geos = [];
    const planted = [];
    for (let i = 0; i < spec.blades; i++) {
      const angle = (i / spec.blades) * Math.PI * 2 + (rng() - 0.5) * spec.angleJitter;
      const h = spec.h[0] + rng() * (spec.h[1] - spec.h[0]);
      const lean = spec.lean[0] + rng() * (spec.lean[1] - spec.lean[0]);
      const width = spec.width[0] + rng() * (spec.width[1] - spec.width[0]);
      const g = makeBladeGeometry(h, lean, width, spec.bend || 1.7, spec.segs || 4);
      g.rotateY(angle);
      const rr = Math.sqrt(rng()) * spec.rootRadius, ra = rng() * Math.PI * 2;
      const ox = Math.cos(ra) * rr, oz = Math.sin(ra) * rr;
      g.translate(ox, 0, oz);
      geos.push(g);
      planted.push({ angle, h, lean, ox, oz });
    }
    if (spec.plumes) {
      const tallest = planted.slice().sort((a, b) => b.h - a.h).slice(0, spec.plumes);
      const ph = spec.plumeHeight || 0.34, pr = spec.plumeRadius || 0.06;
      for (const p of tallest) {
        const head = new THREE.ConeGeometry(pr, ph, 6);
        head.rotateZ(-Math.atan2(p.lean, p.h) * 0.65);
        head.rotateY(p.angle);
        const tx = p.ox + Math.cos(p.angle) * p.lean, tz = p.oz - Math.sin(p.angle) * p.lean;
        head.translate(tx, p.h + ph * 0.30, tz);
        geos.push(head);
      }
    }
    return mergeParts(geos);
  };

  // ---- the nine variants ----
  const FOLIAGE_DEFS = [
    // Bushes: rounded (medium), wide-low (large footprint), tall-column (tall).
    { type: 'bush', variant: 0, name: 'round bush', color: 0x3f8137, make: () => bushParts([
      [0.52, 0.48, 0.52, 0, 0.48, 0, 0.1, 0.3, 0.05],
      [0.42, 0.38, 0.42, 0.38, 0.34, 0.04, 0.2, 0.5, -0.3],
      [0.42, 0.37, 0.40, -0.34, 0.35, 0.20, -0.1, 0.9, 0.2],
      [0.40, 0.36, 0.42, 0.10, 0.34, -0.38, 0.1, 0.3, -0.5],
      [0.41, 0.38, 0.40, -0.18, 0.35, -0.34, 0.3, 0.1, 0.1],
      [0.36, 0.34, 0.36, 0.28, 0.60, 0.10, 0.5, 0.2, 0.2],
      [0.32, 0.30, 0.32, -0.12, 0.78, 0, 0.1, 0.5, 0.3],
    ]) },
    { type: 'bush', variant: 1, name: 'wide low bush', color: 0x4d8b3b, make: () => bushParts([
      [0.66, 0.34, 0.62, 0, 0.32, 0, 0, 0.2, 0],
      ...[0, 1, 2, 3, 4, 5].map((k) => { const a = k * Math.PI / 3 + 0.2; return [0.43, 0.29, 0.40, Math.cos(a) * 0.55, 0.25, Math.sin(a) * 0.55, 0.15, k * 0.8, 0.1]; }),
      [0.34, 0.28, 0.34, 0.22, 0.50, 0.06, 0.3, 0.7, 0],
      [0.32, 0.27, 0.32, -0.24, 0.48, -0.08, 0.2, 0.4, 0.1],
    ]) },
    { type: 'bush', variant: 2, name: 'tall bush', color: 0x2f7038, make: () => bushParts([
      [0.46, 0.42, 0.46, 0, 0.34, 0, 0.1, 0.4, 0],
      [0.34, 0.36, 0.34, 0.24, 0.36, 0.10, 0.2, 0.7, 0.2],
      [0.33, 0.35, 0.32, -0.24, 0.40, -0.08, -0.2, 0.2, 0.1],
      [0.38, 0.40, 0.36, 0.04, 0.68, 0.02, 0.2, 0.9, 0.1],
      [0.30, 0.33, 0.30, 0.20, 0.64, -0.12, 0.3, 0.1, 0.2],
      [0.29, 0.34, 0.28, -0.03, 0.99, 0, -0.1, 0.5, 0.1],
    ]) },
    // Ferns: classic arching rosette, tall narrow upright, low and very wide.
    { type: 'fern', variant: 0, name: 'arching fern', color: 0x5aa646, doubleSided: true, make: () => makeFernGeometry({
      seed: 0xfe001, fronds: 7, angleJitter: 0.22, reach: [0.76, 0.90], rise: [0.60, 0.74], tip: [0.04, 0.10], width: [0.20, 0.25], leaflets: 8, segs: 7,
    }) },
    { type: 'fern', variant: 1, name: 'tall upright fern', color: 0x62b35d, doubleSided: true, make: () => makeFernGeometry({
      seed: 0xfe002, fronds: 8, angleJitter: 0.26, reach: [0.42, 0.56], rise: [0.88, 1.06], tip: [0.12, 0.22], width: [0.19, 0.24], leaflets: 9, segs: 8,
    }) },
    { type: 'fern', variant: 2, name: 'low spreading fern', color: 0x73b955, doubleSided: true, make: () => makeFernGeometry({
      seed: 0xfe003, fronds: 9, angleJitter: 0.18, reach: [1.0, 1.20], rise: [0.34, 0.48], tip: [0.06, 0.12], width: [0.22, 0.27], leaflets: 10, segs: 7,
    }) },
    // Tall grass: dense upright tuft, tall slender plume grass, wide short clump.
    { type: 'tall_grass', variant: 0, name: 'dense upright tuft', color: 0x6fa343, doubleSided: true, make: () => makeGrassGeometry({
      seed: 0x6a001, blades: 20, angleJitter: 0.75, h: [0.85, 1.15], lean: [0.12, 0.35], width: [0.045, 0.07], rootRadius: 0.11, bend: 1.65, segs: 4,
    }) },
    { type: 'tall_grass', variant: 1, name: 'tall plume grass', color: 0xa9ad52, doubleSided: true, make: () => makeGrassGeometry({
      seed: 0x6a002, blades: 14, angleJitter: 0.8, h: [1.25, 1.65], lean: [0.08, 0.28], width: [0.032, 0.052], rootRadius: 0.09, bend: 1.75, segs: 5, plumes: 5, plumeHeight: 0.36, plumeRadius: 0.058,
    }) },
    { type: 'tall_grass', variant: 2, name: 'wide short clump', color: 0x5f9a3f, doubleSided: true, make: () => makeGrassGeometry({
      seed: 0x6a003, blades: 26, angleJitter: 0.7, h: [0.50, 0.80], lean: [0.28, 0.68], width: [0.045, 0.075], rootRadius: 0.14, bend: 1.55, segs: 4,
    }) },
  ];

  // ---- placement: dense natural patchwork over all green ground ----
  // A jittered 8 m lattice with patch-noise acceptance. Only isGreenGround
  // sites (above beach, below snow, not grey rock slope) are eligible; the
  // cabin's 30 m clearing stays open. Types and variants are picked uniformly.
  const rng = mulberry32(0x70f011a9);
  const spacing = 8;
  const perVariant = FOLIAGE_DEFS.map(() => []);
  const perVariantEntries = FOLIAGE_DEFS.map(() => []);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), eul = new THREE.Euler(), pv = new THREE.Vector3(), sv = new THREE.Vector3();
  for (let x = -PR; x <= PR; x += spacing) {
    for (let z = -PR; z <= PR; z += spacing) {
      const px = x + (rng() - 0.5) * 0.9 * spacing, pz = z + (rng() - 0.5) * 0.9 * spacing;
      if (cabinClears(px, pz)) continue;
      if (!isGreenGround(px, pz, 0.42)) continue;
      const patch = 0.5 + 0.5 * fbm(noiseT, px * 0.006 + 37, pz * 0.006 - 19, 2);
      const accept = 0.09 + 0.28 * patch;
      if (rng() >= accept) continue;
      const tr = rng();
      const typeIdx = tr < 1 / 3 ? 0 : tr < 2 / 3 ? 1 : 2;
      const variant = Math.floor(rng() * 3) % 3;
      const defIdx = typeIdx * 3 + variant;
      // Existing bushes are twice their former world size so their red berry
      // clusters are readable and easy to reach; ferns/grass keep scale.
      let scale = 0.82 + rng() * 0.45;
      if (typeIdx === 0) scale *= 2;
      const yy = sampleTerrain(px, pz) - 0.015;
      const yaw = rng() * Math.PI * 2;
      eul.set(0, yaw, 0);
      m4.compose(pv.set(px, yy, pz), q.setFromEuler(eul), sv.set(scale, scale, scale));
      perVariant[defIdx].push(m4.clone());
      const entry = { type: FOLIAGE_DEFS[defIdx].type, variant, x: px, y: yy, z: pz, scale, yaw, defIdx, slot: perVariant[defIdx].length - 1 };
      perVariantEntries[defIdx].push(entry);
      foliageEntries.push(entry);
    }
  }

  // ---- shader LOD (same swap radius as the trees) ----
  const D = BILLBOARD_DIST.toFixed(1);
  const collapse3D = `vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
	mvPosition = instanceMatrix * mvPosition;
	vec3 wOrigin = ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
	if ( distance( wOrigin, cameraPosition ) > ${D} ) {
		gl_Position = vec4( 0.0, 0.0, 0.0, 1.0 );
	} else {
		mvPosition = modelViewMatrix * mvPosition;
		gl_Position = projectionMatrix * mvPosition;
	}
#else
	mvPosition = modelViewMatrix * mvPosition;
	gl_Position = projectionMatrix * mvPosition;
#endif`;
  const collapseBB = `vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
	mvPosition = instanceMatrix * mvPosition;
	vec3 iTr = ( instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
	vec3 wOrigin = ( modelMatrix * vec4( iTr, 1.0 ) ).xyz;
	vec3 off = mvPosition.xyz - iTr;
	vec3 toCam = cameraPosition - wOrigin;
	if ( length( toCam ) <= ${D} ) {
		gl_Position = vec4( 0.0, 0.0, 0.0, 1.0 );
	} else {
		vec3 fwd = toCam / max( length( toCam ), 1e-4 );
		vec3 rightv = cross( vec3( 0.0, 1.0, 0.0 ), fwd );
		if ( length( rightv ) < 1e-5 ) rightv = vec3( 1.0, 0.0, 0.0 );
		rightv = normalize( rightv );
		vec3 upv = vec3( 0.0, 1.0, 0.0 );
		mvPosition = viewMatrix * vec4( wOrigin + rightv * off.x + upv * off.y, 1.0 );
		gl_Position = projectionMatrix * mvPosition;
	}
#else
	mvPosition = modelViewMatrix * mvPosition;
	gl_Position = projectionMatrix * mvPosition;
#endif`;
  const patchFoliageProject = (material, chunk) => {
    material.onBeforeCompile = (shader) => { shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', chunk); };
  };
  // Bake a straight-on orthographic sprite of the variant's real geometry.
  const bakeFoliageSprite = (geo, color, side, sprH, frameW, softGrass = false) => {
    const RT_H = 128, RT_W = Math.max(32, Math.min(512, Math.round(RT_H * frameW / sprH)));
    const rt = new THREE.WebGLRenderTarget(RT_W, RT_H, { generateMipmaps: true });
    rt.texture.magFilter = THREE.LinearFilter;
    rt.texture.minFilter = THREE.LinearMipmapLinearFilter;
    const bakeScene = new THREE.Scene();
    bakeScene.add(new THREE.HemisphereLight(0xcfe5ff, 0x8f7a5a, 1.1));
    const bakeSun = new THREE.DirectionalLight(0xfff1d6, 2.4);
    bakeSun.position.set(120, 180, 60);
    bakeScene.add(bakeSun);
    const bakeMat = new THREE.MeshStandardMaterial({ color, roughness: 1, metalness: 0, side });
    if (softGrass) patchGrassSoftNormals(bakeMat, 'dust-bake-soft-grass-v1');
    bakeScene.add(new THREE.Mesh(geo, bakeMat));
    const bakeCam = new THREE.OrthographicCamera(-frameW / 2, frameW / 2, sprH / 2, -sprH / 2, 0.1, 100);
    bakeCam.position.set(0, sprH / 2, 30);
    const savedColor = renderer.getClearColor(new THREE.Color());
    const savedAlpha = renderer.getClearAlpha();
    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(rt);
    renderer.render(bakeScene, bakeCam);
    renderer.setRenderTarget(null);
    renderer.setClearColor(savedColor, savedAlpha);
    return rt.texture;
  };

  for (let i = 0; i < FOLIAGE_DEFS.length; i++) {
    const def = FOLIAGE_DEFS[i];
    const list = perVariant[i];
    if (!list.length) continue;
    const geo = def.make();
    geo.computeBoundingBox();
    const bb = geo.boundingBox;
    const sprH = Math.max(bb.max.y, 0.2) + 0.06;
    const halfW = Math.max(Math.abs(bb.min.x), Math.abs(bb.max.x), Math.abs(bb.min.z), Math.abs(bb.max.z)) + 0.06;
    const frameW = halfW * 2;
    const side = def.doubleSided ? THREE.DoubleSide : THREE.FrontSide;
    const texture = bakeFoliageSprite(geo, def.color, side, sprH, frameW, def.type === 'tall_grass');

    const mat = new THREE.MeshStandardMaterial({ color: def.color, roughness: 1, metalness: 0, side });
    capFog(mat);
    const detail = new THREE.InstancedMesh(geo, mat, list.length);
    for (let k = 0; k < list.length; k++) detail.setMatrixAt(k, list[k]);
    detail.instanceMatrix.needsUpdate = true;
    detail.frustumCulled = false;
    detail.name = 'foliage_' + def.type + '_v' + def.variant + '_3d';
    patchFoliageProject(mat, collapse3D);
    if (def.type === 'tall_grass') patchGrassSoftNormals(mat, 'dust-tall-grass-soft-v1');
    scene.add(detail);

    const bbGeo = new THREE.PlaneGeometry(frameW, sprH);
    bbGeo.translate(0, sprH / 2, 0);
    const bbMat = new THREE.MeshBasicMaterial({ map: texture, alphaTest: 0.5 });
    capFog(bbMat);
    patchFoliageProject(bbMat, collapseBB);
    const billboards = new THREE.InstancedMesh(bbGeo, bbMat, list.length);
    {
      const p = new THREE.Vector3(), s = new THREE.Vector3(), noRot = new THREE.Quaternion(), mm = new THREE.Matrix4();
      for (let k = 0; k < list.length; k++) {
        list[k].decompose(p, q, s);
        billboards.setMatrixAt(k, mm.compose(p, noRot, s));
      }
      billboards.instanceMatrix.needsUpdate = true;
    }
    billboards.frustumCulled = false;
    billboards.name = 'foliage_' + def.type + '_v' + def.variant + '_billboard';
    scene.add(billboards);
    foliageBillboardMeshes.push(billboards);
    foliageLODGroups.push({ detail, entries: perVariantEntries[i], matrices: list, nearEntries: [], nearCount: 0 });

    foliageVariants.push({
      type: def.type, variant: def.variant, name: def.name, color: def.color, count: list.length,
      detailMesh: detail, billboardMesh: billboards, geometry: geo, material: mat, billboardMaterial: bbMat,
      spriteWidth: Math.max(32, Math.min(512, Math.round(128 * frameW / sprH))), spriteHeight: 128, frameW, frameH: sprH, triangles: geo.index ? geo.index.count / 3 : geo.attributes.position.count / 3,
    });
  }
}

// Low-end camera-distance compaction for the static forest and ground foliage.
// The original shaders still collapse anything beyond BILLBOARD_DIST; this
// routine also shrinks the drawn instance ranges to the nearby set so the GPU
// no longer transforms the other ~250k far vertices every frame. Trees keep
// their canonical matrix in tree.matrix and their original billboard slot in
// tree.bbInst; tree.inst becomes the compact trunk/canopy slot (S.nearTrees
// maps it back for axe raycasts). Foliage is immutable scatter, so each group
// only copies its nearby matrices. Rebuilds happen every 8 m of movement; a
// 18 m margin guarantees the drawn set covers everything inside BILLBOARD_DIST
// until the next rebuild.
function updateLowEndTreeFoliageLOD(force) {
  if (!lowEndForest.enabled) return;
  const cam = camera.position;
  if (!force && !lowEndForest.dirty && lowEndForest.hasCenter) {
    const mx = cam.x - lowEndForest.lastX, mz = cam.z - lowEndForest.lastZ;
    const step = DUST_QUALITY.foliageRebuildMeters;
    if (mx * mx + mz * mz <= step * step) return;
  }
  const near = BILLBOARD_DIST + DUST_QUALITY.foliageNearMargin;
  const near2 = near * near;
  let treeNear = 0, foliageNear = 0;
  for (const S of SPECIES) {
    if (!S.trunkMesh) continue;
    if (!S.nearTrees) S.nearTrees = [];
    const map = S.nearTrees;
    let n = 0;
    // Far trees have no valid compact 3D slot; mutation helpers use bbInst
    // for billboards and skip stale 3D slots safely.
    for (const t of S.trees) t.inst = -1;
    for (const t of S.trees) {
      if (t.state === 'gone') continue;
      const dx = t.base.x - cam.x, dz = t.base.z - cam.z;
      // Trees that are mid-fall are always retained so their animation cannot
      // pop out at the LOD boundary; they are at most a handful.
      if (t.state !== 'falling' && dx * dx + dz * dz > near2) continue;
      map[n] = t;
      t.inst = n;
      S.trunkMesh.setMatrixAt(n, t.matrix);
      S.canopyMesh.setMatrixAt(n, t.matrix);
      n++;
    }
    map.length = n;
    S.trunkMesh.count = n;
    S.canopyMesh.count = n;
    S.trunkMesh.instanceMatrix.needsUpdate = true;
    S.canopyMesh.instanceMatrix.needsUpdate = true;
    treeNear += n;
  }
  for (const g of foliageLODGroups) {
    const map = g.nearEntries;
    const entries = g.entries, mats = g.matrices;
    let n = 0;
    for (let k = 0; k < entries.length; k++) {
      const e = entries[k];
      const dx = e.x - cam.x, dz = e.z - cam.z;
      if (dx * dx + dz * dz > near2) continue;
      g.detail.setMatrixAt(n, mats[k]);
      map[n] = e;
      e.inst = n;
      n++;
    }
    map.length = n;
    g.nearCount = n;
    g.detail.count = n;
    g.detail.instanceMatrix.needsUpdate = true;
    foliageNear += n;
  }
  lowEndForest.lastX = cam.x; lowEndForest.lastZ = cam.z;
  lowEndForest.hasCenter = true; lowEndForest.dirty = false;
  lowEndForest.nearDist = near;
  lowEndForest.treeNear = treeNear;
  lowEndForest.foliageNear = foliageNear;
  lowEndForest.rebuilds++;
  DUST_QUALITY.treeInstancesDrawn = treeNear;
  DUST_QUALITY.foliageInstancesDrawn = foliageNear;
  // Berry and hemp compaction depend only on the same camera center and
  // distance radius. Piggyback on this movement-gated rebuild instead of
  // scanning those lists every frame.
  if (typeof updateLowEndBerryLOD === 'function') updateLowEndBerryLOD();
  if (typeof updateLowEndHempLOD === 'function') updateLowEndHempLOD();
}

const foliageAPI = {
  lodDistance: BILLBOARD_DIST,
  treeLodDistance: BILLBOARD_DIST,
  get lowEndLOD() { return { enabled: lowEndForest.enabled, nearDist: lowEndForest.nearDist, treeNear: lowEndForest.treeNear, foliageNear: lowEndForest.foliageNear, rebuilds: lowEndForest.rebuilds }; },
  types: FOLIAGE_TYPES.slice(),
  get total() { return foliageEntries.length; },
  get instances() { return foliageEntries; },
  get variants() {
    return foliageVariants.map((v) => ({
      type: v.type, variant: v.variant, name: v.name, count: v.count, triangles: v.triangles,
      detailName: v.detailMesh.name, billboardName: v.billboardMesh.name,
      detailInScene: !!v.detailMesh.parent, billboardInScene: !!v.billboardMesh.parent,
      detailKind: v.detailMesh.type, billboardKind: v.billboardMesh.type,
      detailIsInstanced: !!v.detailMesh.isInstancedMesh, billboardIsInstanced: !!v.billboardMesh.isInstancedMesh,
      detailInstances: v.detailMesh.count, billboardInstances: v.billboardMesh.count,
      frameW: v.frameW, frameH: v.frameH, vertexCount: v.geometry.attributes.position.count,
      billboardHasTexture: !!(v.billboardMaterial.map && v.billboardMaterial.map.isTexture),
      doubleSided: v.material.side === THREE.DoubleSide,
      materialType: v.material.type,
      materialUserData: { ...v.material.userData },
      shaderPatched: typeof v.material.onBeforeCompile === 'function' && typeof v.billboardMaterial.onBeforeCompile === 'function',
      spriteWidth: v.spriteWidth, spriteHeight: v.spriteHeight,
    }));
  },
  get countsByType() { return FOLIAGE_TYPES.reduce((a, t) => (a[t] = foliageEntries.filter((e) => e.type === t).length, a), {}); },
  get countsByVariant() { return foliageVariants.map((v) => ({ type: v.type, variant: v.variant, count: v.count })); },
};
