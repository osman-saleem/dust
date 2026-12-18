'use strict';
// Dust client stage: held firearms — magazine/ammo rules, semi/fully automatic
// trigger handling, view + camera recoil, muzzle flash, smoke, brass casings
// and server-authoritative hitscan shots. Runs before the loop/multiplayer stage.

const GUN_SPECS = {
  rifle: {
    id: 'rifle', name: 'Rifle', ammoId: 'rifle_bullets', ammoName: 'Rifle Bullets',
    magazine: 16, intervalMs: 300, automatic: false, automaticName: 'semi-automatic',
    damage: { body: 20, headshot: 50 }, range: 180,
    // The camera settles onto its accumulated recoil target quickly but never
    // snaps: ~95% of a shot's movement is applied in about three time constants.
    cameraRecoil: { rise: 0.036, horizontal: 0.0135, tau: 0.032 },
    view: GUN_VIEW_POSES.rifle.view,
    eject: GUN_VIEW_POSES.rifle.eject,
    flashSize: 0.290, flashLife: 0.060, smokePuffs: 5, casingLife: 4.5,
    ejectVelocity: [2.45, 1.65, 0.32],
  },
  uzi: {
    id: 'uzi', name: 'Uzi', ammoId: '9mm_bullets', ammoName: '9mm Bullets',
    magazine: 30, intervalMs: 100, automatic: true, automaticName: 'fully automatic',
    damage: { body: 14, headshot: 25 }, range: 180,
    cameraRecoil: { rise: 0.018, horizontal: 0.0075, tau: 0.027 },
    view: GUN_VIEW_POSES.uzi.view,
    eject: GUN_VIEW_POSES.uzi.eject,
    flashSize: 0.224, flashLife: 0.048, smokePuffs: 4, casingLife: 4.5,
    ejectVelocity: [2.15, 1.5, 0.30],
  },
};

const GUN = {
  // Both carried guns start with a full chambered magazine. Empty guns never
  // self-reload: R starts a one-second manual reload for the held gun, after
  // which physical rounds move out of inventory ammunition into the magazine.
  magazines: { rifle: GUN_SPECS.rifle.magazine, uzi: GUN_SPECS.uzi.magazine },
  reloading: { rifle: null, uzi: null },
  nextFireAt: { rifle: 0, uzi: 0 },
  triggerHeld: false, triggerWeapon: null,
  viewKick: 0, viewVel: 0,
  camTargetPitch: 0, camAppliedPitch: 0,
  camTargetYaw: 0, camAppliedYaw: 0,
  lastYawKick: 0, lastShotAt: 0, lastWeapon: null,
  shotLog: [],
  stats: {
    shots: 0, rifleShots: 0, uziShots: 0,
    hits: 0, bodyHits: 0, headshotHits: 0, confirmedHits: 0,
    lastTarget: null, lastTargetName: null, lastZone: null, lastDamage: null,
    lastPoint: null, lastWeapon: null, lastShotId: null,
    flashes: 0, smokePuffs: 0, casingsSpawned: 0, casingsLanded: 0,
    reloads: 0, roundsReloaded: 0, dryFires: 0, autoReloads: 0,
    reloadsStarted: 0, reloadsCompleted: 0, reloadsCancelled: 0,
    lastReload: null, lastReloadStart: null, lastReloadCancelled: null,
    lastCasingGroundY: null, lastCasingLandedAt: null,
    lastCasingLanding: null,
    lastFlashAt: null, lastSmokeAt: null, lastCasingAt: null,
    camPitchAdded: 0, camYawAdded: 0, lastYawKick: 0,
    tracersSpawned: 0, localTracers: 0, remoteTracers: 0, remoteFlashes: 0,
    remoteShotsReceived: 0, lastTracerId: null, lastRemoteFlashAt: null, lastRemoteShotAt: null,
    lastRemote: null,
    sparkBursts: 0, sparksSpawned: 0, lastSparkAt: null, lastSparkPoint: null,
    lastSparkWeapon: null, lastSparkSource: null,
  },
};

// Hotbar renderer (stage 08) asks for the loaded-round number by item id.
window.gunMagazineForSlot = (id) => GUN_SPECS[id] && Object.prototype.hasOwnProperty.call(GUN.magazines, id) ? GUN.magazines[id] : null;

// ---- Firearm transient effects ------------------------------------------
let GUN_FX_TEXTURES = null;
function gunFxTextures() {
  if (GUN_FX_TEXTURES) return GUN_FX_TEXTURES;
  // Additive white-gold muzzle star: a tight hot core with uneven hot spikes.
  const flash = document.createElement('canvas'); flash.width = flash.height = 128;
  const f = flash.getContext('2d'); f.translate(64, 64); f.globalCompositeOperation = 'lighter';
  const glow = f.createRadialGradient(0, 0, 0, 0, 0, 59);
  glow.addColorStop(0, 'rgba(255,255,240,1)'); glow.addColorStop(.16, 'rgba(255,240,170,.98)');
  glow.addColorStop(.38, 'rgba(255,177,55,.75)'); glow.addColorStop(.68, 'rgba(255,111,22,.24)');
  glow.addColorStop(1, 'rgba(255,75,0,0)');
  f.fillStyle = glow; f.beginPath(); f.arc(0, 0, 60, 0, Math.PI * 2); f.fill();
  for (let i = 0; i < 11; i++) {
    const a = i * 2.399963 + 0.3, r = i < 4 ? 60 : 25 + (i % 4) * 7;
    const w = i < 4 ? .085 : .045;
    const ray = f.createLinearGradient(0, 0, Math.cos(a) * r, Math.sin(a) * r);
    ray.addColorStop(0, 'rgba(255,250,205,.95)'); ray.addColorStop(.4, 'rgba(255,193,72,.72)');
    ray.addColorStop(1, 'rgba(255,120,20,0)');
    f.fillStyle = ray; f.beginPath(); f.moveTo(Math.cos(a - w) * 5, Math.sin(a - w) * 5);
    f.lineTo(Math.cos(a) * r, Math.sin(a) * r); f.lineTo(Math.cos(a + w) * 5, Math.sin(a + w) * 5); f.closePath(); f.fill();
  }
  // Soft, billowy grey smoke puff with irregular internal density.
  const smoke = document.createElement('canvas'); smoke.width = smoke.height = 128;
  const s = smoke.getContext('2d'); s.globalCompositeOperation = 'lighter';
  let seed = 0x5eedc0de;
  const rnd = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < 25; i++) {
    const a = rnd() * Math.PI * 2, rr = Math.sqrt(rnd()) * 26;
    const x = 64 + Math.cos(a) * rr, y = 64 + Math.sin(a) * rr * .85, r = 15 + rnd() * 20;
    const grad = s.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(255,255,255,' + (0.06 + rnd() * 0.06) + ')');
    grad.addColorStop(.55, 'rgba(255,255,255,' + (0.035 + rnd() * 0.035) + ')');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    s.fillStyle = grad; s.beginPath(); s.arc(x, y, r, 0, Math.PI * 2); s.fill();
  }
  // Fade anything reaching the texture border to exact zero alpha.
  s.globalCompositeOperation = 'destination-in';
  const rim = s.createRadialGradient(64, 64, 18, 64, 64, 62);
  rim.addColorStop(0, 'rgba(0,0,0,1)'); rim.addColorStop(.72, 'rgba(0,0,0,.85)'); rim.addColorStop(1, 'rgba(0,0,0,0)');
  s.fillStyle = rim; s.fillRect(0, 0, 128, 128);
  GUN_FX_TEXTURES = {
    flash: new THREE.CanvasTexture(flash),
    smoke: new THREE.CanvasTexture(smoke),
  };
  GUN_FX_TEXTURES.flash.colorSpace = THREE.SRGBColorSpace;
  GUN_FX_TEXTURES.smoke.colorSpace = THREE.SRGBColorSpace;
  return GUN_FX_TEXTURES;
}

const GUN_FX = { flashes: [], smoke: [], casings: [], worldFlashes: [], nextCasingId: 1 };
// Owner-supplied audio is decoded once. Local shots bypass all distance
// processing; remote shots use the thresholded gain/low-pass curve. Decoding
// starts lazily when a firearm is equipped or a remote firearm state arrives,
// so archery/building-only sessions do not pay for an extra AudioContext.
const GUN_AUDIO = new GunAudioEngine();
// Hitscan damage is immediate, but its visible tracer is a luminous white
// ribbon that races from the actual muzzle to the endpoint at 720 m/s. A short
// trailing segment remains behind the head, then fades away in ~0.085 s.
const GUN_TRACERS = { items: [], nextId: 1, speed: 720, lingerSeconds: 0.085 };
let GUN_CASING_MATERIALS = null;
function gunCasingMaterials() {
  if (GUN_CASING_MATERIALS) return GUN_CASING_MATERIALS;
  GUN_CASING_MATERIALS = {
    brass: new THREE.MeshStandardMaterial({ color: 0xe2ac52, metalness: 0.84, roughness: 0.27,
      emissive: 0x4d2f0a, emissiveIntensity: 0.55, name: 'gun-casing-brass' }),
    rim: new THREE.MeshStandardMaterial({ color: 0xb98435, metalness: 0.88, roughness: 0.30,
      emissive: 0x392309, emissiveIntensity: 0.48, name: 'gun-casing-rim' }),
    bodyGeo: new THREE.CylinderGeometry(0.012, 0.012, 0.058, 10, 1),
    rimGeo: new THREE.CylinderGeometry(0.0155, 0.0155, 0.007, 12, 1),
  };
  return GUN_CASING_MATERIALS;
}

function gunControlAllowed() {
  return hasPointerControl() && !invOpen && !playerDead && BUILD.mode !== 'build' && vmId && !!GUN_SPECS[vmId];
}
function gunAmmoCount(id) {
  let n = 0;
  for (const it of inv) if (it && it.id === id && it.count > 0) n += it.count;
  return n;
}

// A muzzle socket in gunFxGroup's camera-local frame, including the current
// rest/sway/recoil transform of the held model.
function gunMuzzleLocalNow() {
  if (!vmMesh || !isGunViewId(vmId)) return new THREE.Vector3(0.13, -0.05, -0.98);
  const info = gunModels.info(vmId);
  vmMesh.updateWorldMatrix(true, true);
  const world = info.sockets.muzzle.clone().applyMatrix4(vmMesh.matrixWorld);
  return gunViewCamera.worldToLocal(world);
}

function clearGunMuzzleFx() {
  for (const rec of GUN_FX.flashes) {
    if (rec.sprite.parent) rec.sprite.parent.remove(rec.sprite);
    rec.sprite.material.dispose();
  }
  GUN_FX.flashes.length = 0;
  for (const rec of GUN_FX.smoke) {
    if (rec.sprite.parent) rec.sprite.parent.remove(rec.sprite);
    rec.sprite.material.dispose();
  }
  GUN_FX.smoke.length = 0;
}

function clearGunCasings() {
  for (const rec of GUN_FX.casings) if (rec.mesh.parent) rec.mesh.parent.remove(rec.mesh);
  GUN_FX.casings.length = 0;
}

function spawnGunMuzzleFx(weapon) {
  const spec = GUN_SPECS[weapon];
  const tex = gunFxTextures();
  const at = gunMuzzleLocalNow();
  const now = performance.now();
  const mat = new THREE.SpriteMaterial({ map: tex.flash, color: 0xfff0c6, transparent: true,
    depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 1, toneMapped: false, name: 'gun-muzzle-flash' });
  mat.rotation = Math.random() * Math.PI * 2;
  const flash = new THREE.Sprite(mat);
  flash.name = 'gun-muzzle-flash';
  flash.position.copy(at);
  const fs = spec.flashSize * (0.9 + Math.random() * .22);
  flash.scale.set(fs, fs, 1);
  flash.renderOrder = 900;
  flash.frustumCulled = false;
  gunFxGroup.add(flash);
  GUN_FX.flashes.push({ sprite: flash, age: 0, life: spec.flashLife, size: fs });
  GUN.stats.flashes++; GUN.stats.lastFlashAt = now;
  // A few small side tongues make the flash feel like a burst, not a light.
  for (let i = 0; i < 2; i++) {
    const m2 = mat.clone(); m2.map = tex.flash; m2.rotation = Math.random() * Math.PI * 2;
    const tongue = new THREE.Sprite(m2);
    tongue.name = 'gun-muzzle-flash-tongue';
    tongue.position.copy(at).add(new THREE.Vector3((i ? 1 : -1) * fs * .16, (Math.random() - .25) * fs * .13, 0));
    const sz = fs * (.48 + Math.random() * .14); tongue.scale.set(sz * 1.15, sz * .64, 1);
    tongue.renderOrder = 899; tongue.frustumCulled = false; gunFxGroup.add(tongue);
    GUN_FX.flashes.push({ sprite: tongue, age: 0, life: spec.flashLife * (.80 + i * .08), size: sz });
    GUN.stats.flashes++;
  }
  for (let i = 0; i < spec.smokePuffs; i++) {
    // Smoke belongs to the world beyond the muzzle, not to a HUD layer in
    // front of the held gun. Depth-test it against the opaque gun surfaces in
    // the same overlay scene, and emit/drift it down-range (camera -Z). A puff
    // that the barrel or receiver hides must stay hidden; only the part that
    // has cleared the gun is visible. (The flash remains an additive overlay.)
    const sm = new THREE.SpriteMaterial({ map: tex.smoke, color: 0xd4d4d2, transparent: true,
      depthTest: true, depthWrite: false, blending: THREE.NormalBlending, opacity: 0, toneMapped: false, name: 'gun-shot-smoke' });
    sm.rotation = Math.random() * Math.PI * 2;
    const puff = new THREE.Sprite(sm);
    puff.name = 'gun-shot-smoke'; puff.renderOrder = 850 + i; puff.frustumCulled = false;
    puff.position.copy(at).add(new THREE.Vector3((Math.random() - .5) * .025, (Math.random() - .5) * .022, -(.012 + Math.random() * .024)));
    const size = .035 + Math.random() * .025;
    puff.scale.set(size, size, 1); puff.visible = false; gunFxGroup.add(puff);
    const v = new THREE.Vector3((Math.random() - .5) * .12, .055 + Math.random() * .09, -(.28 + Math.random() * .24));
    GUN_FX.smoke.push({ sprite: puff, age: -i * .023, life: .48 + Math.random() * .33, size, grow: .19 + Math.random() * .12,
      vel: v, spin: (Math.random() - .5) * 1.8, peak: spec.id === 'rifle' ? .48 : .37 });
    GUN.stats.smokePuffs++;
  }
  GUN.stats.lastSmokeAt = now;
}

function spawnGunCasing(weapon) {
  const spec = GUN_SPECS[weapon];
  const mats = gunCasingMaterials();
  const group = new THREE.Group(); group.name = 'gun-ejected-casing';
  const body = new THREE.Mesh(mats.bodyGeo, mats.brass); body.name = 'gun-casing-body';
  const rim = new THREE.Mesh(mats.rimGeo, mats.rim); rim.name = 'gun-casing-rim'; rim.position.y = -.030;
  group.add(body, rim);
  // The held model already has its real fitted pose. Use its current matrix
  // only for the asset-local ejection socket, then eject in camera/world axes.
  vmMesh.updateWorldMatrix(true, true);
  const camLocal = new THREE.Vector3().fromArray(spec.eject).applyMatrix4(vmMesh.matrixWorld);
  camera.updateMatrixWorld(true);
  const worldPos = camera.localToWorld(camLocal.clone());
  group.position.copy(worldPos);
  group.quaternion.setFromEuler(new THREE.Euler(Math.random() * 6.28, Math.random() * 6.28, Math.random() * 6.28));
  // Eject right/up/slightly back in the look frame, then rotate that velocity
  // into world space and carry the player's own horizontal motion with it.
  const cv = new THREE.Vector3(spec.ejectVelocity[0], spec.ejectVelocity[1], spec.ejectVelocity[2]);
  cv.x *= .9 + Math.random() * .24; cv.y *= .88 + Math.random() * .3; cv.z *= .9 + Math.random() * .25;
  const worldVel = cv.applyQuaternion(camera.quaternion);
  worldVel.x += vel.x; worldVel.z += vel.z;
  scene.add(group);
  const rec = { id: GUN_FX.nextCasingId++, mesh: group, vel: worldVel,
    angular: new THREE.Vector3((Math.random() - .5) * 42, (Math.random() - .5) * 28, (Math.random() - .5) * 32),
    age: 0, maxAge: spec.casingLife, weapon, resting: false };
  GUN_FX.casings.push(rec);
  const now = performance.now();
  GUN.stats.casingsSpawned++; GUN.stats.lastCasingAt = now;
}

// ---- Fast white tracer streaks ------------------------------------------
// World-space camera-facing quads make a crisp 1-3 px white line independent
// of WebGL's platform-dependent gl.LINES width limit. Every shot—hit, miss,
// local or remote—gets one. The head is the only moving point and advances at
// GUN_TRACERS.speed; hitscan damage has already landed on the server.
function spawnGunTracer({ weapon, start, end, source = 'local', attacker = null, shotId = null }) {
  if (!start || !end) return null;
  const a = start.isVector3 ? start.clone() : new THREE.Vector3().fromArray(start);
  const b = end.isVector3 ? end.clone() : new THREE.Vector3().fromArray(end);
  const fullDistance = a.distanceTo(b);
  if (!(fullDistance > 1e-4)) return null;
  const dir = b.clone().sub(a).normalize();
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(12), 3).setUsage(THREE.DynamicDrawUsage));
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  const material = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 1,
    depthTest: false, depthWrite: false, side: THREE.DoubleSide, toneMapped: false, fog: false,
    blending: THREE.NormalBlending, name: 'gun-tracer-white' });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'gun-tracer-line'; mesh.frustumCulled = false; mesh.renderOrder = 1200;
  mesh.userData.tracer = true; mesh.userData.gunTracer = true;
  scene.add(mesh);
  const trailLength = Math.min(fullDistance, Math.max(4, fullDistance * .5), 24);
  const rec = {
    id: GUN_TRACERS.nextId++, weapon, source, attacker, shotId, mesh, geometry, material,
    start: a, end: b, dir, fullDistance, distance: fullDistance, trailLength,
    speed: GUN_TRACERS.speed, linger: GUN_TRACERS.lingerSeconds,
    flightTime: fullDistance / GUN_TRACERS.speed, age: 0, head: a.clone(), tail: a.clone(),
    opacity: 1, visible: true, width: .02,
  };
  GUN_TRACERS.items.push(rec);
  GUN.stats.tracersSpawned++;
  if (source === 'local') GUN.stats.localTracers++; else GUN.stats.remoteTracers++;
  GUN.stats.lastTracerId = rec.id;
  updateOneGunTracer(rec, 0);
  return rec;
}

const _tracerSide = new THREE.Vector3(), _tracerView = new THREE.Vector3(), _tracerCam = new THREE.Vector3();
function updateOneGunTracer(rec, dt) {
  rec.age += dt;
  const flight = Math.min(rec.age, rec.flightTime);
  const headDistance = Math.min(rec.distance, rec.age * rec.speed);
  rec.head.copy(rec.start).addScaledVector(rec.dir, Math.min(headDistance, rec.distance));
  const tailDistance = Math.max(0, Math.min(headDistance, rec.distance) - rec.trailLength);
  if (headDistance >= rec.flightTime * rec.speed) {
    // Head is pinned at the endpoint; the last few metres of the trail remain
    // behind the impact point and fade out over the short linger window.
    rec.head.copy(rec.start).addScaledVector(rec.dir, rec.distance);
    const tail = Math.max(0, Math.min(rec.distance, rec.trailLength));
    rec.tail.copy(rec.end).addScaledVector(rec.dir, -tail);
  } else rec.tail.copy(rec.start).addScaledVector(rec.dir, tailDistance);
  rec.progress = Math.min(1, headDistance / rec.distance);
  const after = rec.age - rec.flightTime;
  rec.opacity = after <= 0 ? 1 : Math.max(0, 1 - after / rec.linger);
  rec.visible = after < rec.linger && rec.opacity > 0;
  rec.material.opacity = rec.opacity;
  rec.mesh.visible = rec.visible;
  // Camera-facing width scaled with view distance keeps the line readable at
  // both close range and over long sight lines.
  camera.getWorldPosition(_tracerCam);
  _tracerView.copy(_tracerCam).sub(rec.head);
  const camDist = Math.max(.25, _tracerView.length());
  rec.width = Math.min(.55, Math.max(.022, camDist * .0034));
  _tracerSide.crossVectors(rec.dir, _tracerView);
  if (_tracerSide.lengthSq() < 1e-10) _tracerSide.crossVectors(rec.dir, camera.up);
  _tracerSide.normalize().multiplyScalar(rec.width * .5);
  const pos = rec.geometry.attributes.position.array;
  pos[0] = rec.tail.x + _tracerSide.x; pos[1] = rec.tail.y + _tracerSide.y; pos[2] = rec.tail.z + _tracerSide.z;
  pos[3] = rec.tail.x - _tracerSide.x; pos[4] = rec.tail.y - _tracerSide.y; pos[5] = rec.tail.z - _tracerSide.z;
  pos[6] = rec.head.x + _tracerSide.x; pos[7] = rec.head.y + _tracerSide.y; pos[8] = rec.head.z + _tracerSide.z;
  pos[9] = rec.head.x - _tracerSide.x; pos[10] = rec.head.y - _tracerSide.y; pos[11] = rec.head.z - _tracerSide.z;
  rec.geometry.attributes.position.needsUpdate = true;
  rec.geometry.computeBoundingSphere();
}

function updateGunTracers(dt) {
  for (let i = GUN_TRACERS.items.length - 1; i >= 0; i--) {
    const rec = GUN_TRACERS.items[i];
    updateOneGunTracer(rec, dt);
    if (!rec.visible) {
      scene.remove(rec.mesh); rec.geometry.dispose(); rec.material.dispose();
      GUN_TRACERS.items.splice(i, 1);
    }
  }
}
function clearGunTracers() {
  for (const rec of GUN_TRACERS.items) { scene.remove(rec.mesh); rec.geometry.dispose(); rec.material.dispose(); }
  GUN_TRACERS.items.length = 0;
}
// When the room confirms a local hit, pull the still-living tracer's endpoint
// back from its obstruction/range endpoint to the actual server impact point.
function shortenLocalGunTracer(point) {
  if (!Array.isArray(point)) return false;
  for (let i = GUN_TRACERS.items.length - 1; i >= 0; i--) {
    const rec = GUN_TRACERS.items[i];
    if (rec.source !== 'local' || !rec.visible) continue;
    const end = new THREE.Vector3().fromArray(point);
    const dir = end.clone().sub(rec.start); const distance = dir.length();
    if (!(distance > 1e-4)) return false;
    rec.dir.copy(dir.normalize()); rec.end.copy(end); rec.distance = rec.fullDistance = distance;
    rec.flightTime = distance / rec.speed;
    rec.trailLength = Math.min(distance, Math.max(4, distance * .5), 24);
    rec.result = 'hit';
    updateOneGunTracer(rec, 0);
    return true;
  }
  return false;
}

// ---- Third-person/remote muzzle flashes ---------------------------------
function spawnWorldMuzzleFlash(position, direction, weapon) {
  if (!position) return null;
  const at = position.isVector3 ? position.clone() : new THREE.Vector3().fromArray(position);
  const dir = direction ? (direction.isVector3 ? direction.clone().normalize() : new THREE.Vector3().fromArray(direction).normalize()) : null;
  if (dir && dir.lengthSq() > 0) at.addScaledVector(dir, .055);
  const tex = gunFxTextures();
  const root = new THREE.Group(); root.name = 'remote-gun-muzzle-flash'; root.position.copy(at);
  const base = weapon === 'rifle' ? .64 : .47;
  const life = weapon === 'rifle' ? .072 : .056;
  const sprites = [];
  const defs = [[1, 0, 0, 0], [.52, .12, .04, .8], [.42, -.12, -.035, -.6]];
  for (let i = 0; i < defs.length; i++) {
    const [scale, ox, oy, rot] = defs[i];
    const mat = new THREE.SpriteMaterial({ map: tex.flash, color: 0xfff1c8, transparent: true,
      depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 1, toneMapped: false,
      rotation: rot, fog: false, name: 'remote-gun-muzzle-flash' });
    const sprite = new THREE.Sprite(mat); sprite.name = 'remote-gun-muzzle-flash-sprite';
    sprite.position.set(ox * base, oy * base, 0);
    const size = base * scale; sprite.scale.set(size, size, 1); sprite.renderOrder = 1100;
    root.add(sprite); sprites.push({ sprite, material: mat, baseSize: size });
  }
  scene.add(root);
  const rec = { root, sprites, age: 0, life, at: at.clone(), weapon };
  GUN_FX.worldFlashes.push(rec);
  GUN.stats.remoteFlashes++;
  GUN.stats.lastRemoteFlashAt = performance.now();
  return rec;
}
function clearWorldGunFlashes() {
  for (const rec of GUN_FX.worldFlashes) {
    scene.remove(rec.root);
    for (const s of rec.sprites) s.material.dispose();
  }
  GUN_FX.worldFlashes.length = 0;
}

// Bright impact sparks at the actual landing point of a bullet. Reuses the
// existing particle pool/animation (stage 05) so they inherit gravity, random
// cone velocity, shrinking lifetime and "sparkStats" diagnostics. The cone is
// aimed back toward the shooter plus an upward kick, which reads correctly on
// ground, tree trunks, buildings and player hits from either direction.
function spawnGunImpactSparks(point, direction, weapon, source = 'local') {
  if (!point || !direction) return false;
  const p = point.isVector3 ? point.clone() : new THREE.Vector3().fromArray(point);
  const d = direction.isVector3 ? direction.clone().normalize() : new THREE.Vector3().fromArray(direction).normalize();
  if (![p.x, p.y, p.z, d.x, d.y, d.z].every(Number.isFinite) || d.lengthSq() < .5) return false;
  const normal = d.clone().negate();
  const count = weapon === 'rifle' ? 16 : 10;
  spawnToolSparks(p, normal, weapon === 'rifle' || weapon === 'uzi' ? weapon : 'gun', 'gun-impact', count);
  GUN.stats.sparkBursts++; GUN.stats.sparksSpawned += count;
  GUN.stats.lastSparkAt = performance.now(); GUN.stats.lastSparkPoint = p.toArray();
  GUN.stats.lastSparkWeapon = weapon; GUN.stats.lastSparkSource = source;
  return true;
}

function gunRecordShot(weapon) {
  const spec = GUN_SPECS[weapon];
  const now = performance.now();
  GUN.magazines[weapon] = Math.max(0, GUN.magazines[weapon] - 1);
  // Keep an absolutely-timed automatic cadence: frame quantisation must not
  // add its overshoot to every round (which would silently turn 5 Hz into
  // ~4.75 Hz). A fresh burst or a semi-auto click starts from `now`.
  const scheduled = GUN.nextFireAt[weapon];
  const cadenceBase = spec.automatic && scheduled > now - spec.intervalMs ? scheduled : now;
  GUN.nextFireAt[weapon] = cadenceBase + spec.intervalMs;
  GUN.lastShotAt = now; GUN.lastWeapon = weapon;
  GUN.viewVel += spec.view.impulse;
  GUN.camTargetPitch += spec.cameraRecoil.rise;
  const horizontal = (Math.random() * 2 - 1) * spec.cameraRecoil.horizontal;
  GUN.camTargetYaw += horizontal; GUN.lastYawKick = horizontal;
  GUN.stats.shots++; if (weapon === 'rifle') GUN.stats.rifleShots++; else GUN.stats.uziShots++;
  GUN.stats.lastWeapon = weapon; GUN.stats.lastShotId = GUN.stats.shots;
  GUN.stats.camPitchAdded = GUN.camTargetPitch; GUN.stats.camYawAdded = GUN.camTargetYaw;
  GUN.stats.lastYawKick = horizontal;
  GUN.shotLog.push({ at: +now.toFixed(2), weapon, magazine: GUN.magazines[weapon],
    yawKick: horizontal, camTargetPitch: GUN.camTargetPitch, camTargetYaw: GUN.camTargetYaw });
  if (GUN.shotLog.length > 300) GUN.shotLog.splice(0, GUN.shotLog.length - 300);
  renderSlots(); // the hotbar gun icon shows this magazine's new loaded-round number immediately
  spawnGunMuzzleFx(weapon);
  spawnGunCasing(weapon);
  // Each shot plays its authored WAV with a slight per-shot pitch change. The
  // locally-carried gun is full-range/direct (no remote muffle).
  GUN_AUDIO.playShot(weapon, { remote: false, shotId: GUN.stats.shots });
  // Every shot also leaves a white world-space tracer, whether it hits, misses,
  // or happens offline. Start at the real muzzle of the first-person GLB.
  const dir = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(pitch, headYaw, 0, 'YXZ')).normalize();
  const origin = new THREE.Vector3(pos.x, pos.y + EYE_HEIGHT, pos.z);
  // A hitscan stops at the first solid world surface. The client reports only
  // that obstruction distance; the room still owns target/zone/damage.
  const blockedAt = gunWorldHitDistance(origin, dir, spec.range);
  camera.updateMatrixWorld(true);
  const muzzleWorld = camera.localToWorld(gunMuzzleLocalNow());
  const endDistance = Math.min(spec.range, Number.isFinite(blockedAt) ? blockedAt : spec.range);
  const tracerEnd = origin.clone().addScaledVector(dir, endDistance);
  spawnGunTracer({ weapon, start: muzzleWorld, end: tracerEnd, source: 'local',
    attacker: MP && MP.id ? MP.id : 'local', shotId: GUN.stats.shots });
  GUN.lastShotRay = { origin: origin.toArray(), dir: dir.toArray(), muzzle: muzzleWorld.toArray(),
    end: tracerEnd.toArray(), blockedAt: Number.isFinite(blockedAt) ? blockedAt : null };
  const online = !!(MP && MP.online);
  // Offline/single-player has no authoritative echo below, so its local world
  // landing is known now. Online local sparks wait for our own gun:fire echo
  // (hit point for a player, otherwise the confirmed world landing endpoint);
  // that avoids showing sparks behind a target before the hit is resolved.
  if (!online && Number.isFinite(blockedAt)) spawnGunImpactSparks(tracerEnd, dir, weapon, 'offline');
  // Publish after a fresh authoritative state so the room derives this exact
  // camera ray from our current position, head yaw and pitch. The server picks
  // target/zone/damage itself; the client sends no hit target or damage.
  if (online) {
    MP.syncNow();
    if (typeof MP.publishGunFire === 'function') MP.publishGunFire(weapon, GUN.stats.shots, blockedAt);
  }
}

// March the exact aim ray through Dust's existing point-collision/floor
// queries to cap a hitscan at the first wall, trunk, rock, boulder, floor or
// terrain surface in front of the player. This is only the obstruction cap:
// whether a player was hit is still decided by the server's own exact ray.
function gunWorldHitDistance(origin, dir, range) {
  const STEP = 0.22;
  let px = origin.x, py = origin.y, pz = origin.z;
  for (let t = STEP; t <= range; t += STEP) {
    const x = origin.x + dir.x * t, y = origin.y + dir.y * t, z = origin.z + dir.z * t;
    // Only surfaces below the preceding sample count. That makes upward shots
    // under an overhanging floor/roof safe while still stopping at ground.
    const g = groundSupportBelowArrow(x, z, py);
    if (y <= g.y || arrowPointHitsSolid(x, y, z)) {
      // Refine the first blocked sample back to the measured surface so the
      // tracer endpoint and impact sparks sit ON the wall/ground, not up to a
      // 22 cm sample step inside it (where they could be hidden by depth).
      let lo = Math.max(0, t - STEP), hi = t;
      for (let k = 0; k < 8; k++) {
        const mid = (lo + hi) * .5;
        const mx = origin.x + dir.x * mid, my = origin.y + dir.y * mid, mz = origin.z + dir.z * mid;
        const gm = groundSupportBelowArrow(mx, mz, py);
        if (my <= gm.y || arrowPointHitsSolid(mx, my, mz)) hi = mid; else lo = mid;
      }
      return lo; // last clear sample, within ~0.9 mm of the surface
    }
    px = x; py = y; pz = z;
  }
  return Infinity;
}

// ---- Manual, one-second reloads and radial hotbar countdown ---------------
const GUN_RELOAD_MS = 1000;
function gunReloadSnapshot(weapon) {
  const r = GUN.reloading[weapon]; if (!r) return null;
  return { weapon, active: true, remainingMs: r.remainingMs, durationMs: r.durationMs,
    progress: r.progress, startedAt: r.startedAt };
}
function updateGunReloadUI() {
  if (typeof slotEls === 'undefined' || !slotEls.length) return;
  for (let k = 0; k < 6; k++) {
    const slot = slotEls[HOTBAR_START + k], pie = slot && slot.querySelector('.reload-pie');
    if (!slot || !pie) continue;
    const item = inv[HOTBAR_START + k], r = item && GUN.reloading[item.id];
    slot.classList.toggle('reloading', !!r);
    if (r) {
      // Remaining gold wedge starts as the full circle (elapsed=0deg at
      // start); the transparent removed sector grows clockwise until the
      // boundary reaches 360deg and the pie disappears at completion.
      const gone = r.progress * 360;
      pie.style.setProperty('--reload-gone', gone.toFixed(2) + 'deg');
      pie.dataset.progress = r.progress.toFixed(5);
      pie.dataset.remainingMs = r.remainingMs.toFixed(2);
      pie.dataset.weapon = r.weapon;
      slot.dataset.reloading = r.weapon;
      slot.setAttribute('aria-label', `Reloading ${GUN_SPECS[r.weapon].name}: ${Math.round(r.progress * 100)}% complete`);
    } else if (slot.dataset.reloading || (slot.getAttribute('aria-label') || '').startsWith('Reloading ')) {
      pie.style.removeProperty('--reload-gone'); delete pie.dataset.progress; delete pie.dataset.remainingMs; delete pie.dataset.weapon;
      delete slot.dataset.reloading; slot.removeAttribute('aria-label');
    }
  }
}
// Complete the transfer only when the one-second timer reaches zero. Rounds
// are moved out of real reserve inventory stacks; no ammo is created.
function finishGunReload(weapon) {
  const r = GUN.reloading[weapon], spec = GUN_SPECS[weapon];
  if (!r || !spec) return 0;
  GUN.reloading[weapon] = null;
  let need = spec.magazine - GUN.magazines[weapon], moved = 0;
  for (let i = 0; i < inv.length && need > 0; i++) {
    const it = inv[i];
    if (!it || it.id !== spec.ammoId || it.count <= 0) continue;
    const take = Math.min(need, it.count);
    it.count -= take; need -= take; moved += take;
    if (it.count <= 0) inv[i] = null;
  }
  if (moved > 0) {
    GUN.magazines[weapon] += moved;
    GUN.stats.reloads++; GUN.stats.reloadsCompleted++; GUN.stats.roundsReloaded += moved;
    const completedAt = performance.now();
    GUN.stats.lastReload = { weapon, rounds: moved, at: completedAt, startedAt: r.startedAt, completedAt,
      durationMs: r.durationMs, automatic: false };
  }
  renderSlots(); updateGunReloadUI();
  return moved;
}
function updateGunReloads(dt) {
  let active = false;
  for (const weapon of ['rifle', 'uzi']) {
    const r = GUN.reloading[weapon]; if (!r) continue;
    r.remainingMs = Math.max(0, r.remainingMs - dt * 1000);
    r.progress = THREE.MathUtils.clamp(1 - r.remainingMs / r.durationMs, 0, 1);
    if (r.remainingMs <= 1e-7) finishGunReload(weapon); else active = true;
  }
  if (active) updateGunReloadUI();
}
function cancelGunReloads(reason = 'cancelled') {
  let count = 0;
  for (const weapon of ['rifle', 'uzi']) {
    const r = GUN.reloading[weapon]; if (!r) continue;
    GUN.reloading[weapon] = null; count++;
    GUN.stats.reloadsCancelled++;
    GUN.stats.lastReloadCancelled = { weapon, remainingMs: r.remainingMs, progress: r.progress, reason, at: performance.now() };
  }
  if (count) updateGunReloadUI();
  return count;
}
// R / gunAPI.reload(): start the countdown. Returns true (1) when this call
// starts a reload, 0 if full, out of reserve, already busy or not in control.
// Repeated presses cannot restart, extend or stack a reload.
function tryReloadGun() {
  if (!gunControlAllowed()) return 0;
  const weapon = vmId, spec = GUN_SPECS[weapon];
  if (!spec || GUN.reloading[weapon]) return 0;
  if (GUN.magazines[weapon] >= spec.magazine || gunAmmoCount(spec.ammoId) <= 0) return 0;
  const now = performance.now();
  GUN.reloading[weapon] = { weapon, startedAt: now, durationMs: GUN_RELOAD_MS, remainingMs: GUN_RELOAD_MS, progress: 0 };
  GUN.triggerHeld = false; GUN.triggerWeapon = null;
  GUN.stats.reloadsStarted++; GUN.stats.lastReloadStart = { weapon, at: now, durationMs: GUN_RELOAD_MS };
  renderSlots(); updateGunReloadUI();
  return true;
}

function startGunTrigger() {
  if (!gunControlAllowed()) return false;
  GUN.triggerHeld = true; GUN.triggerWeapon = vmId;
  // A click that arrives during the rate-limit window is not queued for the
  // semi-auto Rifle. A held Uzi naturally continues on the update tick.
  return tryFireGun(vmId, false);
}
function releaseGunTrigger() { GUN.triggerHeld = false; GUN.triggerWeapon = null; }

function tryFireGun(weapon = vmId, fromUpdate = false) {
  const spec = GUN_SPECS[weapon];
  if (!spec || weapon !== vmId || !gunControlAllowed()) return false;
  // Trigger pulls during the manual reload countdown are inert. In particular
  // they must not restart the timer, spend reserve, or quietly refill the gun.
  if (GUN.reloading[weapon]) return false;
  const now = performance.now();
  if (now < GUN.nextFireAt[weapon]) return false;
  if (!spec.automatic && fromUpdate) return false;
  if (GUN.magazines[weapon] <= 0) {
    // An empty magazine is a dry click only. Reloading is exclusively the
    // player's explicit R action (tryReloadGun above), never automatic.
    if (!fromUpdate) GUN.stats.dryFires++;
    // Debounce a held dry trigger so diagnostics/tracers do not spin.
    GUN.nextFireAt[weapon] = now + 120;
    return false;
  }
  gunRecordShot(weapon);
  return true;
}

// Cancel a held trigger and transient in-hand muzzle effects when holstering,
// dying or opening other game modes. Already-ejected casings keep falling.
function cancelGunActions() {
  GUN.triggerHeld = false; GUN.triggerWeapon = null;
  cancelGunReloads('holstered-or-dead');
  clearGunMuzzleFx();
}

// A fresh respawn is a fresh character: full magazines again, all transient
// recoil/flash/smoke/casing state reset, and the camera back at zero recoil.
function resetGunState() {
  cancelGunActions();
  GUN.magazines.rifle = GUN_SPECS.rifle.magazine; GUN.magazines.uzi = GUN_SPECS.uzi.magazine;
  GUN.nextFireAt.rifle = 0; GUN.nextFireAt.uzi = 0;
  GUN.viewKick = 0; GUN.viewVel = 0;
  GUN.camTargetPitch = 0; GUN.camAppliedPitch = 0; GUN.camTargetYaw = 0; GUN.camAppliedYaw = 0;
  GUN.lastYawKick = 0;
  clearGunCasings();
  clearGunTracers();
  clearWorldGunFlashes();
  renderSlots(); updateGunReloadUI();
}

// Called every animation frame BEFORE updatePlayer so the camera is built
// from the already-eased recoil-adjusted angles on the same frame.
function updateGun(dt) {
  // Manual reload timers run on game time, even if the trigger is held dry,
  // and finish before any auto-fire check on this same frame.
  updateGunReloads(dt);
  // The viewmodel spring runs even after holstering so a recent shot recovers
  // to exactly zero rather than freezing mid-kick.
  const activeSpec = GUN_SPECS[vmId] || GUN_SPECS.rifle;
  let remain = dt;
  while (remain > 1e-9) {
    const h = Math.min(remain, 0.008); remain -= h;
    GUN.viewVel += (-activeSpec.view.stiffness * GUN.viewKick - activeSpec.view.damping * GUN.viewVel) * h;
    GUN.viewKick += GUN.viewVel * h;
  }
  if (Math.abs(GUN.viewKick) < 1e-5 && Math.abs(GUN.viewVel) < 1e-5) { GUN.viewKick = 0; GUN.viewVel = 0; }
  // Ease both camera-recoil axes toward their accumulated targets. Pitch rise
  // is fixed per weapon/shot; each shot adds an independent small yaw jitter.
  const tau = activeSpec.cameraRecoil.tau;
  const ease = 1 - Math.exp(-dt / tau);
  let dPitch = (GUN.camTargetPitch - GUN.camAppliedPitch) * ease;
  let dYaw = (GUN.camTargetYaw - GUN.camAppliedYaw) * ease;
  if (Math.abs(GUN.camTargetPitch - GUN.camAppliedPitch) < 1e-6) dPitch = GUN.camTargetPitch - GUN.camAppliedPitch;
  if (Math.abs(GUN.camTargetYaw - GUN.camAppliedYaw) < 1e-6) dYaw = GUN.camTargetYaw - GUN.camAppliedYaw;
  if (dPitch !== 0 || dYaw !== 0) {
    GUN.camAppliedPitch += dPitch; GUN.camAppliedYaw += dYaw;
    pitch = THREE.MathUtils.clamp(pitch + dPitch, -1.45, 1.45);
    headYaw += dYaw; yaw += dYaw;
  }
  if (!gunControlAllowed()) { GUN.triggerHeld = false; GUN.triggerWeapon = null; return; }
  const spec = GUN_SPECS[vmId];
  if (spec.automatic && GUN.triggerHeld && GUN.triggerWeapon === vmId) {
    tryFireGun(vmId, true);
  }
}

function updateGunEffects(dt) {
  // Remote players' third-person muzzle flashes are world sprites attached to
  // no viewmodel: they appear at the remote avatar's real authored muzzle.
  for (let i = GUN_FX.worldFlashes.length - 1; i >= 0; i--) {
    const rec = GUN_FX.worldFlashes[i]; rec.age += dt;
    if (rec.age >= rec.life) {
      scene.remove(rec.root);
      for (const s of rec.sprites) s.material.dispose();
      GUN_FX.worldFlashes.splice(i, 1); continue;
    }
    const t = rec.age / rec.life;
    for (const s of rec.sprites) {
      s.material.opacity = Math.pow(1 - t, 1.35);
      const k = s.baseSize * (.82 + t * .70); s.sprite.scale.set(k, k, 1);
    }
  }
  // Muzzle flash is very brief, then fades/shrinks to nothing.
  for (let i = GUN_FX.flashes.length - 1; i >= 0; i--) {
    const rec = GUN_FX.flashes[i]; rec.age += dt;
    if (rec.age >= rec.life) {
      if (rec.sprite.parent) rec.sprite.parent.remove(rec.sprite);
      rec.sprite.material.dispose(); GUN_FX.flashes.splice(i, 1); continue;
    }
    const t = rec.age / rec.life;
    rec.sprite.material.opacity = Math.pow(1 - t, 1.35);
    rec.sprite.scale.setScalar(rec.size * (0.80 + t * 0.75));
    rec.sprite.visible = true;
  }
  // Smoke is emitted slightly staggered after the flash, expands and drifts.
  for (let i = GUN_FX.smoke.length - 1; i >= 0; i--) {
    const rec = GUN_FX.smoke[i]; rec.age += dt;
    if (rec.age < 0) { rec.sprite.visible = false; continue; }
    if (rec.age >= rec.life) {
      if (rec.sprite.parent) rec.sprite.parent.remove(rec.sprite);
      rec.sprite.material.dispose(); GUN_FX.smoke.splice(i, 1); continue;
    }
    const t = rec.age / rec.life;
    rec.sprite.visible = true;
    rec.sprite.position.addScaledVector(rec.vel, dt);
    rec.vel.multiplyScalar(Math.exp(-dt * 1.4)); rec.vel.y += dt * .055;
    rec.sprite.material.rotation += rec.spin * dt;
    const sz = rec.size + rec.grow * Math.sqrt(t);
    rec.sprite.scale.set(sz, sz, 1);
    rec.sprite.material.opacity = rec.peak * Math.pow(Math.sin(Math.PI * Math.min(1, t)), 0.72) * (0.82 + .18 * Math.sin(t * 13 + rec.spin));
  }
  // Brass casings: real world-space ballistic bodies. No bounce, no linger:
  // remove the mesh on the very frame its radius first reaches ground height.
  const CASING_CONTACT_RADIUS = 0.029;
  for (let i = GUN_FX.casings.length - 1; i >= 0; i--) {
    const rec = GUN_FX.casings[i]; rec.age += dt;
    rec.vel.y -= 9.81 * dt;
    rec.mesh.position.addScaledVector(rec.vel, dt);
    rec.mesh.rotation.x += rec.angular.x * dt; rec.mesh.rotation.y += rec.angular.y * dt; rec.mesh.rotation.z += rec.angular.z * dt;
    const p = rec.mesh.position;
    const gy = groundAt(p.x, p.z);
    const touched = p.y - CASING_CONTACT_RADIUS <= gy;
    if (touched || rec.age > rec.maxAge || p.y < -250) {
      if (touched) {
        GUN.stats.casingsLanded++; GUN.stats.lastCasingGroundY = gy; GUN.stats.lastCasingLandedAt = performance.now();
        GUN.stats.lastCasingLanding = { position: [p.x, p.y, p.z], groundY: gy, radius: CASING_CONTACT_RADIUS,
          penetration: gy + CASING_CONTACT_RADIUS - p.y, age: rec.age };
      }
      scene.remove(rec.mesh); GUN_FX.casings.splice(i, 1);
    }
  }
}

const gunAPI = {
  specs: GUN_SPECS,
  get weapon() { return isGunViewId(vmId) ? vmId : null; },
  get state() {
    const now = performance.now();
    const reloads = { rifle: gunReloadSnapshot('rifle'), uzi: gunReloadSnapshot('uzi') };
    return {
      weapon: isGunViewId(vmId) ? vmId : null, magazines: { ...GUN.magazines },
      capacity: { rifle: GUN_SPECS.rifle.magazine, uzi: GUN_SPECS.uzi.magazine },
      reloadDurationMs: GUN_RELOAD_MS,
      reloading: !!(isGunViewId(vmId) && reloads[vmId]),
      reload: isGunViewId(vmId) ? reloads[vmId] : null,
      reloads,
      cooldownMs: { rifle: Math.max(0, GUN.nextFireAt.rifle - now), uzi: Math.max(0, GUN.nextFireAt.uzi - now) },
      triggerHeld: GUN.triggerHeld, triggerWeapon: GUN.triggerWeapon,
      viewKick: GUN.viewKick, viewVel: GUN.viewVel,
      camTargetPitch: GUN.camTargetPitch, camAppliedPitch: GUN.camAppliedPitch,
      camTargetYaw: GUN.camTargetYaw, camAppliedYaw: GUN.camAppliedYaw,
      lastYawKick: GUN.lastYawKick, lastWeapon: GUN.lastWeapon,
      reserve: { rifle: gunAmmoCount('rifle_bullets'), '9mm': gunAmmoCount('9mm_bullets') },
      activeCasings: GUN_FX.casings.length, activeFlashes: GUN_FX.flashes.length, activeSmoke: GUN_FX.smoke.length,
      activeTracers: GUN_TRACERS.items.length, activeWorldFlashes: GUN_FX.worldFlashes.length,
      lastShotRay: GUN.lastShotRay ? { ...GUN.lastShotRay } : null,
      lastRemote: GUN.stats.lastRemote ? { ...GUN.stats.lastRemote, muzzle: GUN.stats.lastRemote.muzzle.slice(), end: GUN.stats.lastRemote.end.slice() } : null,
    };
  },
  get stats() { return { ...GUN.stats,
    ...(GUN.stats.lastReload ? { lastReload: { ...GUN.stats.lastReload } } : {}),
    ...(GUN.stats.lastReloadStart ? { lastReloadStart: { ...GUN.stats.lastReloadStart } } : {}),
    ...(GUN.stats.lastReloadCancelled ? { lastReloadCancelled: { ...GUN.stats.lastReloadCancelled } } : {}) }; },
  get shotLog() { return GUN.shotLog.map((r) => ({ ...r })); },
  get flashes() { return GUN_FX.flashes.map((r) => ({ age: r.age, life: r.life, size: r.size })); },
  get smokePuffs() { return GUN_FX.smoke.map((r) => ({ age: r.age, life: r.life, size: r.sprite.scale.x, opacity: r.sprite.material.opacity, visible: r.sprite.visible, position: r.sprite.position.toArray(), depthTest: r.sprite.material.depthTest, depthWrite: r.sprite.material.depthWrite, renderOrder: r.sprite.renderOrder })); },
  get casings() { return GUN_FX.casings.map((r) => ({ id: r.id, age: r.age, position: r.mesh.position.toArray(), velocity: r.vel.toArray(), angular: r.angular.toArray(), visible: !!r.mesh.parent })); },
  get tracers() { return GUN_TRACERS.items.map((r) => ({ id: r.id, weapon: r.weapon, source: r.source, attacker: r.attacker, shotId: r.shotId,
    age: r.age, flightTime: r.flightTime, linger: r.linger, speed: r.speed, distance: r.distance, progress: r.progress,
    start: r.start.toArray(), end: r.end.toArray(), dir: r.dir.toArray(), head: r.head.toArray(), tail: r.tail.toArray(),
    trailLength: r.tail.distanceTo(r.head), width: r.width, opacity: r.opacity, visible: r.visible,
    color: '#' + r.material.color.getHexString(), geometryType: r.geometry.type, opacityMaterial: r.material.type,
    result: r.result || null })); },
  get worldFlashes() { return GUN_FX.worldFlashes.map((r) => ({ weapon: r.weapon, age: r.age, life: r.life, at: r.at.toArray(),
    spriteCount: r.sprites.length, maxOpacity: Math.max(...r.sprites.map((s) => s.material.opacity)),
    size: r.sprites[0].baseSize })); },
  get audio() { return GUN_AUDIO.snapshot(); },
  audioEngine: GUN_AUDIO,
  mixForDistance: gunAudioMixForDistance,
  tracerConfig: GUN_TRACERS,
  /** Called by the multiplayer room-event handler on an observer client. */
  receiveRemoteShot({ attacker, weapon, shotId, muzzle, end, direction, shotOrigin }) {
    if (!muzzle || !end) return null;
    const start = new THREE.Vector3().fromArray(muzzle);
    const finish = new THREE.Vector3().fromArray(end);
    GUN.stats.remoteShotsReceived++; GUN.stats.lastRemoteShotAt = performance.now();
    spawnWorldMuzzleFlash(start, direction, weapon);
    const tracer = spawnGunTracer({ weapon, start, end: finish, source: 'remote', attacker, shotId });
    let distance = start.distanceTo(camera.position);
    if (shotOrigin) distance = camera.position.distanceTo(new THREE.Vector3().fromArray(shotOrigin));
    const sound = GUN_AUDIO.playShot(weapon, { remote: true, distance, sourceId: attacker, shotId });
    GUN.stats.lastRemote = { attacker, weapon, shotId, distance, gain: sound && sound.gain,
      cutoffHz: sound && sound.cutoffHz, filtered: sound && sound.filtered, rate: sound && sound.rate,
      tracerId: tracer ? tracer.id : null, muzzle: muzzle.slice(), end: end.slice() };
    return { sound, tracer };
  },
  reload: tryReloadGun, startTrigger: startGunTrigger, releaseTrigger: releaseGunTrigger,
  reloadDurationMs: GUN_RELOAD_MS,
  fire: () => tryFireGun(vmId, false),
  countAmmo: gunAmmoCount,
  reset: resetGunState,
  muzzleLocal: gunMuzzleLocalNow,
};

// Physical input release/reload. These are deliberately registered here (not
// in the mousedown handler), so the trigger state always belongs to the gun
// stage and is cleared on mouseup, blur, death or holstering.
window.addEventListener('mouseup', (e) => { if (e.button === 0) releaseGunTrigger(); });
window.addEventListener('blur', () => releaseGunTrigger());
document.addEventListener('keydown', (e) => {
  if (e.code === 'KeyR' && !e.repeat) {
    if (tryReloadGun() > 0) e.preventDefault();
  }
});
// Real user gestures let browsers resume the WebAudio clock after autoplay
// policy suspends a freshly created context. Synthetic test events are harmless.
for (const type of ['pointerdown', 'keydown']) {
  window.addEventListener(type, () => GUN_AUDIO.unlock(), { capture: true, passive: true });
}
