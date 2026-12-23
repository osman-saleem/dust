'use strict';
// Dust client stage: Swing/tool hit handling, chop-mark decals, tree felling and log decay animation.
// Loaded in manifest order by client/boot.js as a classic script so stages share
// the same global lexical environment. See client/README.md before editing.
// ---------------- Chopping trees ----------------
// Left-click swings the held axe. When the slash lands, a ray from the screen
// centre tests the trunk instanced mesh; a hit deposits a cut-mark decal on
// the trunk, one wood into the inventory, and chips the tree's health. At
// zero health the tree tips away from the chopper, lies on the ground, then
// shrinks out of existence. Fallen logs take the same swing: ten hits grind
// them into the ground, decal and wood included, and the log shrinks away.

const CHOP_REACH = 4.0;    // metres from the eye to the struck surface
// Tree total: 1000 wood, delivered as 50 per axe hit across the 20-hit chop.
const { TREE_WOOD_TOTAL, TREE_WOOD_PER_HIT, SWING_CFG } = globalThis.DustRules;
// A tool can start one swing per interval. Holding LMB repeats at this rate;
// the slash animation finishes earlier, leaving a short recovery beat.
// Task 6 hit animation keys, in camera-local vmGroup space. The model's head
// sits at the group origin, so `hit.p` is literally where the toolhead lands
// on the screen: just left/above the exact centre and closer to the camera,
// i.e. right where the crosshair ray is pointing. `wind` cocks the tool high
// and to the right, `hit` is the full-force contact pose, `follow` carries the
// swing past the target down-left, then the tool springs back to rest.
const SWING_ANIM = {
  axe: {
    windup: { p: [0.412, 0.128, -0.505], r: [0.72, -1.47, -0.24], s: [0.955, 0.955, 0.955] },
    // Broad blade profile facing the target, cutting edge on the crosshair.
    hit: { p: [-0.026, 0.012, -0.462], r: [-0.25, -0.85, 0.25], s: [1.115, 1.135, 1.115] },
    follow: { p: [-0.098, -0.105, -0.458], r: [-0.43, -0.60, 0.40], s: [1.03, 1.04, 1.03] },
  },
  pickaxe: {
    windup: { p: [0.41, 0.158, -0.50], r: [0.62, -1.45, -0.27], s: [0.95, 0.95, 0.95] },
    // Double-pointed head spread wide across the crosshair, both pick tips
    // visible either side of centre as it bites into the aimed surface.
    hit: { p: [-0.018, 0.026, -0.458], r: [-0.05, -0.90, 0.15], s: [1.14, 1.16, 1.14] },
    follow: { p: [-0.096, -0.112, -0.452], r: [-0.27, -0.67, 0.30], s: [1.03, 1.04, 1.03] },
  },
  // Short mallet tap shown when a hammer upgrade is accepted.
  hammer: {
    windup: { p: [0.39, 0.16, -0.50], r: [0.52, -1.25, -0.24], s: [0.97, 0.97, 0.97] },
    hit: { p: [-0.015, 0.02, -0.47], r: [-0.08, -0.92, 0.12], s: [1.06, 1.08, 1.06] },
    follow: { p: [-0.07, -0.09, -0.47], r: [-0.30, -0.78, 0.26], s: [1.02, 1.03, 1.02] },
  },
};

// Smooth (C1 at all joins) per-tool swing pose for normalized swing progress
// u in [0,1]. Returns the complete camera-local pose for vmGroup.
function swingPose(tool, u) {
  const cfg = SWING_CFG[tool], A = SWING_ANIM[tool];
  if (!cfg || !A) return null;
  u = THREE.MathUtils.clamp(u, 0, 1);
  const i = cfg.impact;
  const windEnd = i * 0.54;
  const holdEnd = i + 0.055;
  const followEnd = Math.min(0.90, i + 0.19);
  const rest = { p: VM_REST.p, r: VM_REST.r, s: [1, 1, 1] };
  const mix = (a, b, t) => ({
    p: [a.p[0] + (b.p[0] - a.p[0]) * t, a.p[1] + (b.p[1] - a.p[1]) * t, a.p[2] + (b.p[2] - a.p[2]) * t],
    r: [a.r[0] + (b.r[0] - a.r[0]) * t, a.r[1] + (b.r[1] - a.r[1]) * t, a.r[2] + (b.r[2] - a.r[2]) * t],
    s: [a.s[0] + (b.s[0] - a.s[0]) * t, a.s[1] + (b.s[1] - a.s[1]) * t, a.s[2] + (b.s[2] - a.s[2]) * t],
  });
  let P;
  if (u <= windEnd) {
    // Snappy anticipation: pull back/up quickly, easing into the cocked pose.
    const t = windEnd > 0 ? u / windEnd : 1;
    P = mix(rest, A.windup, 1 - Math.pow(1 - t, 3));
  } else if (u < i) {
    // Strike: explosive launch off the wind-up that decelerates hard into the
    // target, so the tool reaches the centre just before the hit registers and
    // is already there on the frame sparks/decal/damage fire.
    const t = (u - windEnd) / (i - windEnd);
    P = mix(A.windup, A.hit, 1 - Math.pow(1 - t, 4));
  } else if (u <= holdEnd) {
    // Impact hit-stop: hold the head on the crosshair for a beat (the tiny
    // overshoot gives it weight), with the pop in scale reading as the jolt.
    const t = (u - i) / (holdEnd - i);
    const settle = 1 + 0.045 * Math.sin(t * Math.PI);
    P = mix(A.hit, A.hit, 1);
    P.p[2] += 0.012 * t; // press slightly in through the target
    P.s = [A.hit.s[0] * settle, A.hit.s[1] * settle, A.hit.s[2] * settle];
  } else if (u <= followEnd) {
    // Follow-through: carry the momentum past centre, down and to the left.
    const t = (u - holdEnd) / (followEnd - holdEnd);
    P = mix(A.hit, A.follow, 1 - Math.pow(1 - t, 3));
  } else {
    // Elastic recovery back to the exact resting carry pose.
    const t = (u - followEnd) / (1 - followEnd);
    const e = t * t * (3 - 2 * t);
    P = mix(A.follow, rest, e);
    const wob = Math.sin(t * Math.PI * 2) * Math.exp(-3.1 * t) * (1 - t);
    P.p[0] += wob * 0.032; P.p[1] += wob * 0.020; P.p[2] += wob * 0.010;
    P.r[0] += wob * 0.065; P.r[2] += wob * 0.115;
    P.s[0] += wob * 0.025; P.s[1] -= wob * 0.02; P.s[2] += wob * 0.025;
  }
  // Juicy impact buzz: a very short, quickly decaying camera-local shudder
  // starts at contact so the tool feels like it just slammed into something.
  if (u >= i) {
    const d = u - i;
    const vib = Math.sin(d * 430) * Math.exp(-d / 0.060);
    P.p[0] += vib * 0.0055; P.p[1] += vib * 0.0048;
    P.r[0] += vib * 0.022; P.r[2] += vib * 0.045;
  }
  return P;
}
const TIP_DUR = 1.1;       // seconds for the trunk to tip over
const LIE_DUR = 1.4;       // seconds it lies on the ground before vanishing
const SHRINK_DUR = 0.9;    // seconds it shrinks out of existence
const LOG_DECAY_DUR = 0.7; // seconds a ground log shrinks away after the last hit

let swingT = -1; // < 0 = not swinging
let swingHit = false;
let swingTool = null;
let swingCooldown = 0;
let primaryHeld = false;
const fallingTrees = [];
const fallingLogs = [];

const chopRay = new THREE.Raycaster();
const CENTER_NDC = new THREE.Vector2(0, 0);
const _tm = new THREE.Matrix4(), _tn = new THREE.Matrix4();
const _tq = new THREE.Quaternion();
const _zeroM = new THREE.Matrix4().makeScale(0, 0, 0);

function startSwing() {
  const tool = vmId;
  if (!hasPointerControl() || invOpen || BUILD.mode === 'build' || !SWING_CFG[tool] || swingT >= 0 || swingCooldown > 0) return false;
  swingT = 0;
  swingHit = false;
  swingTool = tool;
  // Cooldown is measured from swing start so held-input hits land exactly once
  // per interval (axe 1.0 s, pickaxe 1.5 s).
  swingCooldown = SWING_CFG[tool].interval;
  return true;
}

// Windup, fast slash down, eased recovery; continuous at both joins.
function swingAngle(u) {
  if (u < 0.3) return 0.45 * (1 - Math.pow(1 - u / 0.3, 2));
  if (u < 0.55) return 0.45 - 2.15 * Math.pow((u - 0.3) / 0.25, 1.6);
  return -1.7 * (1 - Math.pow(1 - (u - 0.55) / 0.45, 3));
}

function updateSwing(dt) {
  if (swingCooldown > 0) swingCooldown = Math.max(0, swingCooldown - dt);
  const tool = (vmId === 'axe' || vmId === 'pickaxe' || vmId === 'hammer') ? vmId : null;
  if (!tool || !hasPointerControl() || invOpen || BUILD.mode === 'build') {
    primaryHeld = false;
    swingT = -1; swingTool = null;
    return;
  }
  if (swingT >= 0) {
    const cfg = SWING_CFG[swingTool];
    swingT += dt / cfg.duration;
    if (swingT >= cfg.impact && !swingHit) {
      swingHit = true;
      if (swingTool === 'pickaxe') pickaxeHit(); else if (swingTool === 'axe') chopHit();
    }
    if (swingT >= 1) { swingT = -1; swingTool = null; }
  }
  // Held LMB: as soon as the cadence cooldown expires, start the next swing.
  if (primaryHeld && tool && swingT < 0 && swingCooldown <= 0) startSwing();
}

// The cut mark: an irregular gouge — dark shadowed rim around lighter fresh
// wood, grain scratches inside, a couple of splinters at the lip.
function makeChopMarkTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const c = cv.getContext('2d');
  // Deep shadow of the cut, jagged outline.
  c.beginPath();
  c.moveTo(12, 62);
  c.lineTo(28, 44);
  c.lineTo(50, 50);
  c.lineTo(76, 38);
  c.lineTo(106, 56);
  c.lineTo(116, 76);
  c.lineTo(100, 94);
  c.lineTo(66, 90);
  c.lineTo(34, 98);
  c.closePath();
  c.fillStyle = '#241505';
  c.fill();
  // Freshly cut wood along the lower lip.
  c.beginPath();
  c.moveTo(20, 66);
  c.lineTo(44, 58);
  c.lineTo(74, 56);
  c.lineTo(104, 68);
  c.lineTo(96, 86);
  c.lineTo(62, 82);
  c.lineTo(36, 88);
  c.closePath();
  c.fillStyle = '#9c7a4e';
  c.fill();
  // Grain scratches inside the gouge.
  c.strokeStyle = 'rgba(70,48,24,0.8)';
  c.lineWidth = 2;
  for (let i = 0; i < 4; i++) {
    c.beginPath();
    c.moveTo(26 + i * 6, 74 - i * 3);
    c.lineTo(58 + i * 8, 70 - i * 4);
    c.stroke();
  }
  // Splinters at the rim.
  c.strokeStyle = '#241505';
  c.lineWidth = 3;
  c.beginPath(); c.moveTo(30, 46); c.lineTo(22, 36); c.stroke();
  c.beginPath(); c.moveTo(96, 60); c.lineTo(110, 48); c.stroke();
  return cv;
}

const chopTex = new THREE.CanvasTexture(makeChopMarkTexture());
chopTex.colorSpace = THREE.SRGBColorSpace;
const decalMat = new THREE.MeshStandardMaterial({
  map: chopTex, alphaTest: 0.45, roughness: 1, metalness: 0,
  polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
});
capFog(decalMat);
// The mark is a tiny painted patch in the struck mesh's own geometry space:
// 0.10 model units here versus the old 0.30 * tree.scale world quad, i.e. a
// third of its width. It is lifted just enough to stay in front of the bark.
const TREE_DECAL_WIDTH = 0.1;
const DECAL_LIFT = 0.002;
const _dm = new THREE.Matrix4();

// Clip a convex decal-space polygon against one side of its square.
function clipDecalPoly(poly, axis, bound, keepGreater) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const da = keepGreater ? a[axis] - bound : bound - a[axis];
    const db = keepGreater ? b[axis] - bound : bound - b[axis];
    const ina = da >= -1e-12, inb = db >= -1e-12;
    if (ina) out.push(a);
    if (ina !== inb) {
      const f = da / (da - db);
      out.push({
        s: a.s + (b.s - a.s) * f, t: a.t + (b.t - a.t) * f,
        x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, z: a.z + (b.z - a.z) * f,
      });
    }
  }
  return out;
}

// Build a decal by clipping the surface itself instead of pasting a flat quad
// over it. A half-size window is projected along the struck face's normal onto
// every front-facing triangle, clipped to the window, then lifted along each
// triangle's own normal. The result hugs faceted trunks/logs and simply stops
// at silhouette edges, so no part of the picture extends into thin air.
function makeSurfaceDecalGeometry(geo, hit, matrix, width, lift) {
  const inv = new THREE.Matrix4().copy(matrix).invert();
  const P = hit.point.clone().applyMatrix4(inv);
  const N = hit.face.normal.clone().normalize();
  const ref = Math.abs(N.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const U = new THREE.Vector3().crossVectors(ref, N).normalize();
  const V = new THREE.Vector3().crossVectors(N, U).normalize();
  // A little roll so repeated chops do not line up (same range as before).
  const roll = (Math.random() - 0.5) * 0.6;
  const cs = Math.cos(roll), sn = Math.sin(roll);
  // Rolled decal axes; U x V is still the hit face's normal N.
  const U2 = U.clone().multiplyScalar(cs).addScaledVector(V, sn);
  const V2 = V.clone().multiplyScalar(cs).addScaledVector(U, -sn);
  const h = width / 2;
  const pos = geo.attributes.position;
  const idx = geo.index;
  const triCount = idx ? idx.count / 3 : pos.count / 3;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), fn = new THREE.Vector3();
  const positions = [], normals = [], uvs = [];
  const project = (p) => {
    const dx = p.x - P.x, dy = p.y - P.y, dz = p.z - P.z;
    return {
      s: dx * U2.x + dy * U2.y + dz * U2.z,
      t: dx * V2.x + dy * V2.y + dz * V2.z,
      x: p.x, y: p.y, z: p.z,
    };
  };
  for (let ti = 0; ti < triCount; ti++) {
    const ia = idx ? idx.getX(ti * 3) : ti * 3;
    const ib = idx ? idx.getX(ti * 3 + 1) : ti * 3 + 1;
    const ic = idx ? idx.getX(ti * 3 + 2) : ti * 3 + 2;
    a.fromBufferAttribute(pos, ia);
    b.fromBufferAttribute(pos, ib);
    c.fromBufferAttribute(pos, ic);
    e1.subVectors(b, a); e2.subVectors(c, a);
    fn.crossVectors(e1, e2);
    if (fn.lengthSq() < 1e-14) continue;
    fn.normalize();
    // Only the outward-visible part of the surface can receive paint.
    if (fn.dot(N) <= 1e-4) continue;
    let poly = [project(a), project(b), project(c)];
    poly = clipDecalPoly(poly, 's', -h, true);
    if (poly.length < 3) continue;
    poly = clipDecalPoly(poly, 's', h, false);
    if (poly.length < 3) continue;
    poly = clipDecalPoly(poly, 't', -h, true);
    if (poly.length < 3) continue;
    poly = clipDecalPoly(poly, 't', h, false);
    if (poly.length < 3) continue;
    // Keep the winding facing outward along the triangle normal.
    let area2 = 0;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length];
      area2 += p.s * q.t - q.s * p.t;
    }
    if (area2 < 0) poly.reverse();
    if (Math.abs(area2) < 1e-12) continue;
    const tri = [];
    for (const p of poly) {
      tri.push({
        x: p.x + fn.x * lift, y: p.y + fn.y * lift, z: p.z + fn.z * lift,
        u: p.s / width + 0.5, v: p.t / width + 0.5,
      });
    }
    for (let i = 1; i < tri.length - 1; i++) {
      for (const p of [tri[0], tri[i], tri[i + 1]]) {
        positions.push(p.x, p.y, p.z);
        normals.push(fn.x, fn.y, fn.z);
        uvs.push(p.u, p.v);
      }
    }
  }
  if (!positions.length) return null;
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return out;
}

function addChopDecal(tree, hit) {
  // High quality reads the original float32 instance matrix. Low-end uses the
  // canonical tree.matrix: its compact near-only slot can differ from the
  // original mesh slot and a remote hit may reference a tree outside the draw
  // range, while the canonical matrix is always current.
  if (DUST_QUALITY.lowEnd) _dm.copy(tree.matrix);
  else hit.object.getMatrixAt(hit.instanceId, _dm);
  const geo = makeSurfaceDecalGeometry(hit.object.geometry, hit, _dm, TREE_DECAL_WIDTH, DECAL_LIFT);
  if (!geo) return;
  const mesh = new THREE.Mesh(geo, decalMat);
  // Geometry is in the trunk's own space, so the decal uses the tree's current
  // instance matrix. When the tree tips, updateFallingTrees() copies each new
  // instance matrix to these meshes as well: the paint stays on the bark.
  mesh.matrixAutoUpdate = false;
  mesh.matrix.copy(_dm);
  mesh.matrixWorldNeedsUpdate = true;
  scene.add(mesh);
  tree.decals.push({ mesh });
}

// A gouge on a fallen log, projected/clipped onto its facets the same way.
// It is big and stationary, so keep its old world-size rule and remove the
// mesh when the log finishes shrinking away.
function addLogDecal(c, hit) {
  logMesh.getMatrixAt(c.idx, _dm);
  const girth = new THREE.Vector3().setFromMatrixColumn(_dm, 0).length();
  const worldWidth = Math.min(0.5 * c.r1, 1.8);
  const geo = makeSurfaceDecalGeometry(
    hit.object.geometry, hit, _dm, worldWidth / girth, 0.012 / girth
  );
  if (!geo) return;
  const mesh = new THREE.Mesh(geo, decalMat);
  mesh.matrixAutoUpdate = false;
  mesh.matrix.copy(_dm);
  mesh.matrixWorldNeedsUpdate = true;
  scene.add(mesh);
  c.decals.push(mesh);
}

function chopHit() {
  chopRay.setFromCamera(CENTER_NDC, camera);
  let tree = null, hitObj = null;
  // The closest alive trunk of any species takes the hit; each species has
  // its own instanced mesh, so scan them all and compare distances.
  for (const S of SPECIES) {
    if (!S.trunkMesh) continue;
    for (const h of chopRay.intersectObject(S.trunkMesh, false)) {
      const t = (S.nearTrees && S.nearTrees[h.instanceId]) || S.trees[h.instanceId];
      if (t && t.state === 'alive' && h.distance <= CHOP_REACH &&
          (!tree || hitObj.distance > h.distance)) {
        tree = t; hitObj = h;
      }
    }
  }
  let logC = null, logHit = null;
  if (logMesh) {
    const hits = chopRay.intersectObject(logMesh, false);
    for (const h of hits) {
      const c = logColliders[h.instanceId];
      if (c && c.alive && h.distance <= CHOP_REACH) {
        logC = c; logHit = h;
        break;
      }
    }
  }
  // Whichever valid target the swing is closest to takes the hit.
  if (tree && logC && logHit.distance >= hitObj.distance) { logC = null; logHit = null; }
  if (!tree && !logC) return; // swung at air, or out of reach
  // Bright sparks fly from every successful axe contact (trunk or fallen log).
  const hitPoint = tree ? hitObj.point : logHit.point;
  spawnToolSparks(hitPoint, chopRay.ray.direction.clone().negate(), 'axe', tree ? 'tree' : 'log', 15);
  const woodGain = tree ? TREE_WOOD_PER_HIT : 1;
  addItem('wood', woodGain);
  if (tree) {
    tree.health = Math.max(0, tree.health - 1);
    addChopDecal(tree, hitObj);
    if (tree.health <= 0) startFell(tree);
    if (MP && !applyingRemote) MP.hitTree(tree, hitObj.point, hitObj.face && hitObj.face.normal, chopRay.ray.direction);
    return;
  }
  logC.health = Math.max(0, logC.health - 1);
  addLogDecal(logC, logHit);
  if (logC.health <= 0) startLogDecay(logC);
  if (MP && !applyingRemote) MP.hitLog(logC, logHit.point, logHit.face && logHit.face.normal, chopRay.ray.direction);
}

// Pickaxe contact: only the harvestable rock kinds. Each of the 14 hits
// immediately deposits that hit's share into the inventory. Rewards use floor
// cumulative shares so integer counts add up exactly to the node's totals:
// stone1000 → mostly71/72 per hit; metal600 →43/42 + rare high-quality at hits
// 7 and14 (2 total); sulfur300 →22/21 per hit; high-quality metal gives 400
// metal ore + 20 high-quality metal ore over its 14 hits. The 14th breaks it.
function pickaxeHit() {
  chopRay.setFromCamera(CENTER_NDC, camera);
  const aliveMeshes = resourceNodes.filter((n) => n.alive).map((n) => n.mesh);
  if (!aliveMeshes.length) return;
  const hits = chopRay.intersectObjects(aliveMeshes, false);
  let hit = null, node = null;
  for (const h of hits) {
    if (h.distance <= CHOP_REACH && h.object.userData.resourceNode) {
      hit = h; node = h.object.userData.resourceNode; break;
    }
  }
  if (!node || !node.alive) return;
  node.health--;
  node.hitsTaken++;
  const hitNo = node.hitsTaken;
  for (const [item, total] of Object.entries(node.rewards)) {
    const amount = Math.floor(total * hitNo / node.maxHealth) - Math.floor(total * (hitNo - 1) / node.maxHealth);
    if (amount <= 0) continue;
    node.collected[item] = (node.collected[item] || 0) + amount;
    addItem(item, amount);
  }
  spawnToolSparks(hit.point, chopRay.ray.direction.clone().negate(), 'pickaxe', node.type,
    node.type === 'metal' ? 18 : node.type === HIGH_QUALITY_RESOURCE_KIND ? 22 : 14);
  if (node.health <= 0) {
    node.alive = false;
    node.deadAt = performance.now();
    scene.remove(node.mesh);
    if (node.collider) removeCollider(node.collider);
  }
  if (MP && !applyingRemote) MP.hitResource(node, hit.point, chopRay.ray.direction);
}

function startFell(tree, dir = null) {
  if (tree.state !== 'alive') return;
  tree.state = 'falling';
  tree.deadAt = performance.now();
  tree.fall = { phase: 'tip', t: 0, theta: 0 };
  let dx, dz;
  if (dir && Number.isFinite(dir.x) && Number.isFinite(dir.z)) { dx = dir.x; dz = dir.z; }
  else { dx = tree.base.x - pos.x; dz = tree.base.z - pos.z; }
  const len = Math.hypot(dx, dz);
  if (len > 1e-3) tree.fallDir.set(dx / len, 0, dz / len); // away from the chopper
  else tree.fallDir.set(1, 0, 0);
  // Rotation axis about which a positive angle tips the crown toward fallDir.
  tree.axis.set(tree.fallDir.z, 0, -tree.fallDir.x);
  if (tree.col) tree.col.r = 0; // no longer a standing obstacle
  // The far-distance sprite must never show a standing tree again.
  if (tree.bbMesh) {
    tree.bbMesh.setMatrixAt(tree.bbInst === undefined ? tree.inst : tree.bbInst, _zeroM);
    tree.bbMesh.instanceMatrix.needsUpdate = true;
  }
  for (const d of tree.decals) d.mesh.matrixAutoUpdate = false;
  fallingTrees.push(tree);
}

function updateFallingTrees(dt) {
  for (let k = fallingTrees.length - 1; k >= 0; k--) {
    const tree = fallingTrees[k];
    const f = tree.fall;
    f.t += dt;
    let shrink = 1;
    if (f.phase === 'tip') {
      const u = Math.min(f.t / TIP_DUR, 1);
      f.theta = (Math.PI / 2) * u * u; // gravity-like acceleration
      if (u >= 1) { f.phase = 'lie'; f.t = 0; }
    } else if (f.phase === 'lie') {
      f.theta = Math.PI / 2;
      if (f.t >= LIE_DUR) { f.phase = 'shrink'; f.t = 0; }
    } else {
      const u = Math.min(f.t / SHRINK_DUR, 1);
      shrink = 1 - u * u;
      f.theta = Math.PI / 2;
      if (u >= 1) {
        // Gone: collapse both instances and drop the marks.
        tree.mesh.setMatrixAt(tree.inst, _zeroM);
        tree.canopyMesh.setMatrixAt(tree.inst, _zeroM);
        tree.mesh.instanceMatrix.needsUpdate = true;
        tree.canopyMesh.instanceMatrix.needsUpdate = true;
        for (const d of tree.decals) scene.remove(d.mesh);
        tree.decals.length = 0;
        tree.matrix.makeScale(0, 0, 0);
        tree.state = 'gone';
        if (MP && !applyingRemote) MP.treeGone(tree);
        fallingTrees.splice(k, 1);
        continue;
      }
    }
    // M = T(pivot) · R(axis, θ) · T(-pivot) · M0, with a uniform shrink
    // centred on the pivot layered on top (uniform scale commutes with
    // rotation, so folding it into the rotation matrix is exact).
    _tm.makeRotationAxis(tree.axis, f.theta);
    if (shrink < 1) _tm.scale(shrink, shrink, shrink);
    _tn.makeTranslation(-tree.pivot.x, -tree.pivot.y, -tree.pivot.z);
    _tm.multiply(_tn);
    _tn.makeTranslation(tree.pivot.x, tree.pivot.y, tree.pivot.z);
    _tm.premultiply(_tn);
    _tm.multiply(tree.matrix0);
    tree.mesh.setMatrixAt(tree.inst, _tm);
    tree.canopyMesh.setMatrixAt(tree.inst, _tm);
    tree.matrix.copy(_tm);
    tree.mesh.instanceMatrix.needsUpdate = true;
    tree.canopyMesh.instanceMatrix.needsUpdate = true;
    // The cut marks ride along with the trunk.
    for (const d of tree.decals) {
      d.mesh.matrix.copy(_tm);
      d.mesh.matrixWorldNeedsUpdate = true;
    }
  }
}

// ---------------- Grinding away fallen logs ----------------
// The last hit on a log collapses its collider (the player walks through it),
// then the instance shrinks toward its own centre and vanishes.

function startLogDecay(c) {
  c.alive = false;
  fallingLogs.push({ c, t: 0 });
}

function updateFallingLogs(dt) {
  for (let k = fallingLogs.length - 1; k >= 0; k--) {
    const f = fallingLogs[k];
    f.t += dt;
    const c = f.c;
    const u = Math.min(f.t / LOG_DECAY_DUR, 1);
    if (u >= 1) {
      logMesh.setMatrixAt(c.idx, _zeroM);
      logMesh.instanceMatrix.needsUpdate = true;
      for (const m of c.decals) scene.remove(m);
      c.decals.length = 0;
      if (MP && !applyingRemote) MP.logGone(c);
      fallingLogs.splice(k, 1);
      continue;
    }
    // Uniform scale about the instance origin (the log's centre): multiply the
    // basis columns, leave the translation, so the trunk shrinks in place.
    const shrink = 1 - u * u;
    _tm.copy(c.m);
    _tm.scale(shrink, shrink, shrink);
    logMesh.setMatrixAt(c.idx, _tm);
    logMesh.instanceMatrix.needsUpdate = true;
    for (const m of c.decals) {
      m.matrix.copy(_tm);
      m.matrixWorldNeedsUpdate = true;
    }
  }
}
