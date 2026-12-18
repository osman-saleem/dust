'use strict';
// Dust client stage: held firearms — magazine/ammo rules, semi/fully automatic
// trigger handling, view + camera recoil, muzzle flash, smoke, brass casings
// and server-authoritative hitscan shots. Runs before the loop/multiplayer stage.

const GUN_SPECS = {
  rifle: {
    id: 'rifle', name: 'Rifle', ammoId: 'rifle_bullets', ammoName: 'Rifle Bullets',
    magazine: 16, intervalMs: 500, automatic: false, automaticName: 'semi-automatic',
    damage: { body: 20, headshot: 50 }, range: 180,
    // The camera settles onto its accumulated recoil target quickly but never
    // snaps: ~95% of a shot's movement is applied in about three time constants.
    cameraRecoil: { rise: 0.012, horizontal: 0.0045, tau: 0.032 },
    view: GUN_VIEW_POSES.rifle.view,
    eject: GUN_VIEW_POSES.rifle.eject,
    flashSize: 0.145, flashLife: 0.060, smokePuffs: 5, casingLife: 4.5,
    ejectVelocity: [2.45, 1.65, 0.32],
  },
  uzi: {
    id: 'uzi', name: 'Uzi', ammoId: '9mm_bullets', ammoName: '9mm Bullets',
    magazine: 30, intervalMs: 200, automatic: true, automaticName: 'fully automatic',
    damage: { body: 14, headshot: 25 }, range: 180,
    cameraRecoil: { rise: 0.006, horizontal: 0.0025, tau: 0.027 },
    view: GUN_VIEW_POSES.uzi.view,
    eject: GUN_VIEW_POSES.uzi.eject,
    flashSize: 0.112, flashLife: 0.048, smokePuffs: 4, casingLife: 4.5,
    ejectVelocity: [2.15, 1.5, 0.30],
  },
};

const GUN = {
  // Both carried guns start with a full chambered magazine. Reloading (R, or
  // the automatic reload when a dry trigger is pressed) moves physical rounds
  // out of the ordinary inventory ammunition stacks into the magazine.
  magazines: { rifle: GUN_SPECS.rifle.magazine, uzi: GUN_SPECS.uzi.magazine },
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
    lastReload: null, lastCasingGroundY: null, lastCasingLandedAt: null,
    lastCasingLanding: null,
    lastFlashAt: null, lastSmokeAt: null, lastCasingAt: null,
    camPitchAdded: 0, camYawAdded: 0, lastYawKick: 0,
  },
};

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

const GUN_FX = { flashes: [], smoke: [], casings: [], nextCasingId: 1 };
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
    const sm = new THREE.SpriteMaterial({ map: tex.smoke, color: 0xd4d4d2, transparent: true,
      depthTest: false, depthWrite: false, blending: THREE.NormalBlending, opacity: 0, toneMapped: false, name: 'gun-shot-smoke' });
    sm.rotation = Math.random() * Math.PI * 2;
    const puff = new THREE.Sprite(sm);
    puff.name = 'gun-shot-smoke'; puff.renderOrder = 850 + i; puff.frustumCulled = false;
    puff.position.copy(at).add(new THREE.Vector3((Math.random() - .5) * .025, (Math.random() - .5) * .022, .008 + Math.random() * .02));
    const size = .035 + Math.random() * .025;
    puff.scale.set(size, size, 1); puff.visible = false; gunFxGroup.add(puff);
    const v = new THREE.Vector3((Math.random() - .35) * .13, .09 + Math.random() * .11, .035 + Math.random() * .05);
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
  spawnGunMuzzleFx(weapon);
  spawnGunCasing(weapon);
  // Publish after a fresh authoritative state so the room derives this exact
  // camera ray from our current position, head yaw and pitch. The server picks
  // target/zone/damage itself; the client sends no hit target or damage.
  if (MP && MP.online) {
    // A hitscan stops at the first solid world surface. The client reports
    // only that obstruction distance; the room still owns target/zone/damage.
    const dir = new THREE.Vector3(0, 0, -1).applyEuler(new THREE.Euler(pitch, headYaw, 0, 'YXZ')).normalize();
    const origin = new THREE.Vector3(pos.x, pos.y + EYE_HEIGHT, pos.z);
    const blockedAt = gunWorldHitDistance(origin, dir, spec.range);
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
    if (y <= g.y) return t;
    if (arrowPointHitsSolid(x, y, z)) return t;
    px = x; py = y; pz = z;
  }
  return Infinity;
}

// Instantly refill the current gun's magazine from real inventory stacks.
// Returns the number of rounds moved (0 when full or out of reserve).
function reloadGun(weapon = vmId, automatic = false) {
  const spec = GUN_SPECS[weapon];
  if (!spec) return 0;
  let need = spec.magazine - GUN.magazines[weapon];
  if (need <= 0) return 0;
  let moved = 0;
  for (let i = 0; i < inv.length && need > 0; i++) {
    const it = inv[i];
    if (!it || it.id !== spec.ammoId || it.count <= 0) continue;
    const take = Math.min(need, it.count);
    it.count -= take; need -= take; moved += take;
    if (it.count <= 0) inv[i] = null;
  }
  if (moved > 0) {
    GUN.magazines[weapon] += moved;
    GUN.stats.reloads++; GUN.stats.roundsReloaded += moved;
    GUN.stats.lastReload = { weapon, rounds: moved, at: performance.now(), automatic: !!automatic };
    if (automatic) GUN.stats.autoReloads++;
    renderSlots();
  }
  return moved;
}
function tryReloadGun() {
  if (!gunControlAllowed()) return 0;
  return reloadGun(vmId, false);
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
  const now = performance.now();
  if (now < GUN.nextFireAt[weapon]) return false;
  if (!spec.automatic && fromUpdate) return false;
  if (GUN.magazines[weapon] <= 0) {
    const loaded = reloadGun(weapon, true);
    if (loaded <= 0) {
      if (!fromUpdate) GUN.stats.dryFires++;
      // Debounce a held dry trigger so diagnostics do not spin.
      GUN.nextFireAt[weapon] = now + 120;
      return false;
    }
  }
  gunRecordShot(weapon);
  return true;
}

// Cancel a held trigger and transient in-hand muzzle effects when holstering,
// dying or opening other game modes. Already-ejected casings keep falling.
function cancelGunActions() {
  GUN.triggerHeld = false; GUN.triggerWeapon = null;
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
}

// Called every animation frame BEFORE updatePlayer so the camera is built
// from the already-eased recoil-adjusted angles on the same frame.
function updateGun(dt) {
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
    return {
      weapon: isGunViewId(vmId) ? vmId : null, magazines: { ...GUN.magazines },
      capacity: { rifle: GUN_SPECS.rifle.magazine, uzi: GUN_SPECS.uzi.magazine },
      cooldownMs: { rifle: Math.max(0, GUN.nextFireAt.rifle - now), uzi: Math.max(0, GUN.nextFireAt.uzi - now) },
      triggerHeld: GUN.triggerHeld, triggerWeapon: GUN.triggerWeapon,
      viewKick: GUN.viewKick, viewVel: GUN.viewVel,
      camTargetPitch: GUN.camTargetPitch, camAppliedPitch: GUN.camAppliedPitch,
      camTargetYaw: GUN.camTargetYaw, camAppliedYaw: GUN.camAppliedYaw,
      lastYawKick: GUN.lastYawKick, lastWeapon: GUN.lastWeapon,
      reserve: { rifle: gunAmmoCount('rifle_bullets'), '9mm': gunAmmoCount('9mm_bullets') },
      activeCasings: GUN_FX.casings.length, activeFlashes: GUN_FX.flashes.length, activeSmoke: GUN_FX.smoke.length,
    };
  },
  get stats() { return { ...GUN.stats, ...(GUN.stats.lastReload ? { lastReload: { ...GUN.stats.lastReload } } : {}) }; },
  get shotLog() { return GUN.shotLog.map((r) => ({ ...r })); },
  get flashes() { return GUN_FX.flashes.map((r) => ({ age: r.age, life: r.life, size: r.size })); },
  get smokePuffs() { return GUN_FX.smoke.map((r) => ({ age: r.age, life: r.life, size: r.sprite.scale.x, opacity: r.sprite.material.opacity, visible: r.sprite.visible, position: r.sprite.position.toArray() })); },
  get casings() { return GUN_FX.casings.map((r) => ({ id: r.id, age: r.age, position: r.mesh.position.toArray(), velocity: r.vel.toArray(), angular: r.angular.toArray(), visible: !!r.mesh.parent })); },
  reload: tryReloadGun, startTrigger: startGunTrigger, releaseTrigger: releaseGunTrigger,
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
