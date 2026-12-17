import * as THREE from 'three';

// Procedural clay furnace model. One geometry factory serves all four uses:
// the placed deployable, its ghost preview, the held viewmodel (same model at
// a smaller uniform scale) and the dropped world item. The placed record owns
// the returned flame/glow/light parts so it can animate them while burning.
let clayTex = null;
let glowTex = null;
const geometryCache = {};

// Outer lathe silhouette [radius, height] from bottom centre to top centre,
// shared with the player's collision profile so the hitbox follows the visible
// pot belly, narrowing shoulder, neck and crown instead of one fat cylinder.
export const FURNACE_BODY_PROFILE = [
  [0.00, 0.00], [0.414, 0.000], [0.476, 0.018], [0.500, 0.060], [0.498, 0.098],
  [0.480, 0.150], [0.462, 0.220], [0.448, 0.330], [0.446, 0.420], [0.458, 0.530],
  [0.468, 0.635], [0.456, 0.750], [0.424, 0.850], [0.376, 0.934], [0.324, 0.996],
  [0.287, 1.040], [0.274, 1.100], [0.284, 1.155], [0.276, 1.225], [0.238, 1.297],
  [0.200, 1.355], [0.177, 1.393], [0.000, 1.395],
];

function getClayTexture() {
  if (clayTex) return clayTex;
  const S = 256;
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  const c = cv.getContext('2d');
  let seed = 0xc1a7f022;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) | 0; return ((seed >>> 0) / 4294967296); };
  const g = c.createLinearGradient(0, 0, S, S);
  g.addColorStop(0, '#ad6240'); g.addColorStop(.5, '#c1774d'); g.addColorStop(1, '#a35838');
  c.fillStyle = g; c.fillRect(0, 0, S, S);
  // Hand-worked clay: mottled warm/cool earth patches.
  for (let i = 0; i < 320; i++) {
    const x = rnd() * S, y = rnd() * S, r = 2 + rnd() * 15;
    c.fillStyle = rnd() < .5 ? 'rgba(230,157,106,' + (0.03 + rnd() * .10) + ')' : 'rgba(75,34,23,' + (0.025 + rnd() * .11) + ')';
    c.beginPath(); c.ellipse(x, y, r, r * (.4 + rnd() * .8), rnd() * Math.PI, 0, Math.PI * 2); c.fill();
  }
  // Grog / sand temper flecks.
  for (let i = 0; i < 900; i++) {
    const x = rnd() * S, y = rnd() * S, r = .3 + rnd() * 1.1;
    c.fillStyle = rnd() < .55 ? 'rgba(255,210,166,' + (.10 + rnd() * .25) + ')' : 'rgba(62,27,18,' + (.12 + rnd() * .24) + ')';
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
  }
  // Throwing rings left by the potter's wheel, and fine drying cracks.
  for (let y = 0; y < S; y += 11 + Math.floor(rnd() * 7)) {
    c.strokeStyle = 'rgba(86,40,26,' + (.07 + rnd() * .09) + ')'; c.lineWidth = .7 + rnd() * 1.1;
    c.beginPath();
    for (let x = 0; x <= S; x += 8) { const yy = y + Math.sin(x * .055 + y) * 1.8; if (x === 0) c.moveTo(x, yy); else c.lineTo(x, yy); }
    c.stroke();
    c.strokeStyle = 'rgba(255,203,153,0.09)'; c.lineWidth = .6; c.beginPath(); c.moveTo(0, y + 2.1); c.lineTo(S, y + 2.1); c.stroke();
  }
  for (let i = 0; i < 15; i++) {
    let x = rnd() * S, y = rnd() * S;
    c.strokeStyle = 'rgba(56,25,17,' + (.15 + rnd() * .15) + ')'; c.lineWidth = .5 + rnd() * .7;
    c.beginPath(); c.moveTo(x, y);
    for (let k = 0; k < 4 + Math.floor(rnd() * 4); k++) { x += (rnd() - .5) * 16; y += 4 + rnd() * 11; c.lineTo(x, y); }
    c.stroke();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  clayTex = tex; return tex;
}

function getGlowTexture() {
  if (glowTex) return glowTex;
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const c = cv.getContext('2d');
  const g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,224,148,0.95)'); g.addColorStop(.20, 'rgba(255,157,60,0.60)');
  g.addColorStop(.48, 'rgba(255,103,26,0.24)'); g.addColorStop(1, 'rgba(255,80,12,0)');
  c.fillStyle = g; c.fillRect(0, 0, 128, 128);
  glowTex = new THREE.CanvasTexture(cv); glowTex.colorSpace = THREE.SRGBColorSpace; return glowTex;
}

function getGeometry() {
  if (geometryCache.body) return geometryCache;
  // Pot-bellied hand-thrown clay kiln. Max radius is exactly 0.50 m, so its
  // width is 1.00 m = one third of the 3 m wall module. Origin at bottom centre.
  const profile = FURNACE_BODY_PROFILE.map(([x, y]) => new THREE.Vector2(x, y));
  geometryCache.body = new THREE.LatheGeometry(profile, 40);
  geometryCache.baseBand = new THREE.TorusGeometry(0.476, 0.018, 8, 40); geometryCache.baseBand.rotateX(Math.PI / 2);
  geometryCache.shoulderBand = new THREE.TorusGeometry(0.427, 0.016, 8, 40); geometryCache.shoulderBand.rotateX(Math.PI / 2);
  geometryCache.bellyBand = new THREE.TorusGeometry(0.449, 0.012, 7, 40); geometryCache.bellyBand.rotateX(Math.PI / 2);
  geometryCache.neckBand = new THREE.TorusGeometry(0.279, 0.025, 8, 32); geometryCache.neckBand.rotateX(Math.PI / 2);
  geometryCache.crownBand = new THREE.TorusGeometry(0.204, 0.027, 8, 32); geometryCache.crownBand.rotateX(Math.PI / 2);
  geometryCache.topHole = new THREE.CircleGeometry(0.174, 28); geometryCache.topHole.rotateX(-Math.PI / 2);
  geometryCache.topGlow = new THREE.CircleGeometry(0.16, 28); geometryCache.topGlow.rotateX(-Math.PI / 2);
  // True arched doorway surround, extruded out from the pot.
  const arch = (w, h, r, PathClass) => {
    const p = new PathClass(); const side = h - r;
    if (PathClass === THREE.Shape) {
      p.moveTo(-r, 0); p.lineTo(r, 0); p.lineTo(r, side); p.absarc(0, side, r, 0, Math.PI, false);
      p.lineTo(-r, 0); p.closePath();
    } else {
      p.moveTo(-r, 0); p.lineTo(-r, side); p.absarc(0, side, r, Math.PI, 0, true);
      p.lineTo(r, 0); p.lineTo(-r, 0); p.closePath();
    }
    return p;
  };
  const outer = arch(0.50, 0.48, 0.25, THREE.Shape);
  outer.holes.push(arch(0.38, 0.39, 0.19, THREE.Path));
  geometryCache.archFrame = new THREE.ExtrudeGeometry(outer, { depth: 0.065, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2, curveSegments: 16 });
  const openingShape = arch(0.39, 0.40, 0.195, THREE.Shape);
  geometryCache.opening = new THREE.ShapeGeometry(openingShape, 16);
  // Small hand-moulded rivets along the chimney shoulder.
  geometryCache.studGeo = new THREE.IcosahedronGeometry(0.022, 1);
  // Teardrop flame tongue (closed at both ends), 0.40 units tall, ~0.19 wide.
  geometryCache.flame = new THREE.LatheGeometry([
    [0.00, 0.00], [0.042, 0.012], [0.076, 0.062], [0.094, 0.125], [0.085, 0.195],
    [0.062, 0.258], [0.035, 0.320], [0.014, 0.368], [0.000, 0.402],
  ].map(([x, y]) => new THREE.Vector2(x, y)), 12);
  geometryCache.coal = new THREE.DodecahedronGeometry(0.035, 0);
  return geometryCache;
}

export function buildFurnaceModel({ ghost = false, ghostMat = null, scale = 1, withLight = true } = {}) {
  const G = getGeometry();
  const root = new THREE.Group();
  root.name = ghost ? 'furnace-ghost' : 'furnace-model';
  const mat = (m) => ghost ? ghostMat : m;
  const meshes = [];
  const add = (parent, geo, material, x = 0, y = 0, z = 0, name = '') => {
    const m = new THREE.Mesh(geo, mat(material));
    m.position.set(x, y, z); if (name) m.name = name;
    m.userData.vmDepthTest = !ghost;
    parent.add(m); meshes.push(m); return m;
  };
  const clayMap = getClayTexture();
  const clay = new THREE.MeshStandardMaterial({ map: clayMap, color: 0xffffff, roughness: 0.92, metalness: 0.0, bumpMap: clayMap, bumpScale: 0.012 });
  const clayWarm = new THREE.MeshStandardMaterial({ map: clayMap, color: 0xf3c6a3, roughness: 0.90, metalness: 0.0, bumpMap: clayMap, bumpScale: 0.008 });
  const clayDark = new THREE.MeshStandardMaterial({ color: 0x633523, roughness: 0.93, metalness: 0.0 });
  const firedRim = new THREE.MeshStandardMaterial({ color: 0x8a4d34, roughness: 0.86, metalness: 0.0 });
  const soot = new THREE.MeshStandardMaterial({ color: 0x180d09, roughness: 1.0, metalness: 0.0, side: THREE.DoubleSide });

  add(root, G.body, clay, 0, 0, 0, 'furnace-clay-body');
  add(root, G.baseBand, firedRim, 0, 0.087, 0, 'furnace-foot-band');
  add(root, G.bellyBand, clayDark, 0, 0.305, 0, 'furnace-lower-coil');
  add(root, G.shoulderBand, firedRim, 0, 0.786, 0, 'furnace-shoulder-band');
  add(root, G.neckBand, clayDark, 0, 1.125, 0, 'furnace-neck-rim');
  add(root, G.crownBand, firedRim, 0, 1.357, 0, 'furnace-crown-lip');
  add(root, G.topHole, soot, 0, 1.398, 0, 'furnace-top-mouth');
  // Tiny raised clay studs around the upper shoulder for hand-built detail.
  for (let k = 0; k < 12; k++) {
    const a = k * Math.PI / 6 + 0.13;
    const stud = add(root, G.studGeo, clayWarm, Math.cos(a) * 0.411, 0.896, Math.sin(a) * 0.411, 'furnace-shoulder-stud');
    stud.scale.set(1.0, 1.0, 0.68); stud.rotation.y = -a;
  }
  // Fired clay arch surround at the front (+Z), with a sooty dark interior.
  const arch = add(root, G.archFrame, clayWarm, 0, 0.170, 0.450, 'furnace-arch-surround');
  arch.renderOrder = ghost ? 0 : 1;
  add(root, G.opening, soot, 0, 0.176, 0.457, 'furnace-firebox-interior');
  // A row of clay keys along the arch crown (small moulded blocks).
  for (const [x, y, rz] of [[-0.165, 0.535, -0.34], [-0.083, 0.598, -0.15], [0.083, 0.598, 0.15], [0.165, 0.535, 0.34]]) {
    const key = add(root, G.studGeo, firedRim, x, y, 0.514, 'furnace-arch-key');
    key.scale.set(1.35, .85, .70); key.rotation.z = rz;
  }

  let flameGroup = null, light = null, emberMat = null, glowMat = null, topGlowMat = null, flames = [];
  if (!ghost) {
    flameGroup = new THREE.Group(); flameGroup.name = 'furnace-flames'; flameGroup.visible = false; root.add(flameGroup);
    emberMat = new THREE.MeshStandardMaterial({ color: 0x4a1b0e, roughness: 0.94, metalness: 0, emissive: 0xff4c14, emissiveIntensity: 1.7 });
    const emberPositions = [[-0.112, 0.215, 0.472], [-0.055, 0.204, 0.486], [0.012, 0.211, 0.48], [0.074, 0.219, 0.473], [0.112, 0.208, 0.467], [-0.014, 0.257, 0.476]];
    for (const [x, y, z] of emberPositions) {
      const m = add(flameGroup, G.coal, emberMat, x, y, z, 'furnace-ember');
      m.scale.set(1.15, .72 + (x > 0 ? .1 : -.06), .72); m.rotation.set(x * 3, y * 9, z * 4);
    }
    const flameDefs = [
      // x, base y, z, scaleX, scaleY, colour, opacity, phase
      [-0.072, 0.215, 0.474, 0.66, 0.78, 0xff5410, 0.92, 0.3],
      [0.072, 0.215, 0.475, 0.72, 0.84, 0xff6514, 0.92, 1.5],
      [0.004, 0.232, 0.482, 0.95, 1.02, 0xff7b18, 0.93, 2.7],
      [-0.030, 0.226, 0.479, 0.56, 0.74, 0xffb52e, 0.96, 1.0],
      [0.034, 0.225, 0.480, 0.52, 0.66, 0xffd44a, 0.97, 2.1],
    ];
    for (const [x, y, z, sx, sy, color, opacity, phase] of flameDefs) {
      const fm = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
      const m = add(flameGroup, G.flame, fm, x, y, z, 'furnace-flame-tongue');
      m.scale.set(sx, sy, sx); m.renderOrder = 4;
      flames.push({ mesh: m, sx, sy, phase });
    }
    topGlowMat = new THREE.MeshBasicMaterial({ map: getGlowTexture(), color: 0xff8a32, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    add(flameGroup, G.topGlow, topGlowMat, 0, 1.405, 0, 'furnace-top-ember-glow');
    glowMat = new THREE.SpriteMaterial({ map: getGlowTexture(), color: 0xff8a36, transparent: true, opacity: 0.50, depthWrite: false, blending: THREE.AdditiveBlending });
    const glow = new THREE.Sprite(glowMat); glow.name = 'furnace-warm-glow'; glow.scale.set(0.90, 0.82, 1); glow.position.set(0, 0.39, 0.508); flameGroup.add(glow);
    if (withLight) {
      // Logical per-furnace glow record. It stays out of the renderer's light
      // list (visible=false) so placing/removing/equipping a furnace never
      // changes the scene's point-light count and forces every material's
      // shader to recompile. main.js mirrors the active intensities onto a
      // fixed pool of real point lights, which keeps the warm illumination
      // without the frame-long hitch. Tests and tools still read intensity and
      // parent from this object exactly as before.
      light = new THREE.PointLight(0xff9145, 0, 5.4, 1.75);
      light.name = 'furnace-fire-light'; light.position.set(0, 0.43, 0.57);
      light.visible = false;
      root.add(light);
    }
  }
  root.scale.setScalar(scale);
  root.userData.furnaceModel = true;
  root.userData.modelType = 'clay-furnace';
  root.userData.isItemModel = true;
  root.userData.furnaceWidth = 1.0;
  root.userData.furnaceHeight = 1.405;
  root.userData.restUpright = true;
  root.userData.restLift = 0;
  const parts = { flameGroup, light, emberMat, glowMat, topGlowMat, flames, phase: 0 };
  root.userData.parts = parts;
  return { root, meshes, parts, width: 1.0, height: 1.405 };
}

// Animate the visible fire and its gentle warm bounce. Called only for placed
// furnaces; viewmodel and dropped copies keep their flames hidden / unlit.
export function updateFurnaceFire(parts, burning, dt) {
  if (!parts || !parts.flameGroup) return;
  parts.flameGroup.visible = !!burning;
  if (parts.light) parts.light.intensity = burning ? 3.25 + Math.sin(parts.phase * 10.3) * 0.38 + Math.sin(parts.phase * 21.7) * 0.16 : 0;
  if (!burning) return;
  parts.phase += dt;
  const t = parts.phase;
  for (const f of parts.flames) {
    const wob = Math.sin(t * (8.4 + f.phase) + f.phase * 2.3);
    const wob2 = Math.sin(t * 17.2 + f.phase * 4.1);
    f.mesh.scale.set(f.sx * (0.92 + 0.09 * wob + 0.035 * wob2), f.sy * (0.91 + 0.13 * wob + 0.055 * wob2), f.sx);
    f.mesh.rotation.z = 0.15 * Math.sin(t * 6.3 + f.phase * 1.8) + 0.055 * Math.sin(t * 14.1 + f.phase);
    f.mesh.position.x += Math.sin(t * 4.7 + f.phase * 2.0) * 0.00035;
  }
  if (parts.emberMat) parts.emberMat.emissiveIntensity = 1.55 + 0.45 * Math.sin(t * 8.6) + 0.18 * Math.sin(t * 19.1);
  if (parts.glowMat) parts.glowMat.opacity = 0.46 + 0.07 * Math.sin(t * 7.7) + 0.03 * Math.sin(t * 18.4);
  if (parts.topGlowMat) parts.topGlowMat.opacity = 0.78 + 0.13 * Math.sin(t * 9.3) + 0.05 * Math.sin(t * 23.1);
}
