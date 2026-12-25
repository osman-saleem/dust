'use strict';
// Dust client stage: Held-item viewmodel poses/sway/swing-aware transform, hotbar runtime, inventory drag/drop and screen-to-ground ray-march.
// Loaded in manifest order by client/boot.js as a classic script so stages share
// the same global lexical environment. See client/README.md before editing.
// ---- Viewmodel: the held item, rendered as a child of the camera ----
scene.add(camera); // required so the camera's children (the viewmodel) render
const vmGroup = new THREE.Group();
camera.add(vmGroup);
// ---- Held firearm viewmodels: authored GLBs, matched to the reference photos ----------
// The Rifle/Uzi photos are perspective viewport captures at a much narrower
// lens than Dust's adjustable world FOV. Rendering carried firearms in their
// own depth-cleared overlay pass lets their lens (fitted to the pixels of the
// reference shots) stay fixed while the world FOV slider remains free.
const GUN_VIEW_POSES = {
  rifle: {
    // Camera-relative native asset placement fitted against rifle-viewmodel.png.
    // The fit used the models at unit scale; held copies use the same uniform
    // 0.25 scale on both translation and geometry so projection is identical.
    rest: { p: [0.171027223, -0.1365692405, -0.6127444975], r: [-0.009748137, 1.668825226, 0.082286848] },
    start: { p: [0.225, -0.47, -0.49], r: [-0.12, 1.668825226, 0.082286848] },
    scale: 0.25, fov: 42.36879, reference: 'rifle-viewmodel.png',
    sway: { walkSprint: 0.38, look: 0.32 },
    // Recoil is a real damped spring in viewmodel space: back toward the eye,
    // up, and muzzle rise. Values are metres / radians at kick == 1.
    view: { kickBack: 0.038, kickUp: 0.010, kickRight: 0.004, kickRotX: 0.115, kickRotZ: -0.028,
      stiffness: 1800, damping: 48, impulse: 240 },
    eject: [0.025, 0.155, 0.205],
  },
  uzi: {
    // Camera-relative native asset placement fitted against uzi-viewmodel.png.
    // The owner asked for the Uzi carry pose a little lower after the initial
    // reference fit: 2.8 cm down in camera-local Y (~43 px at 720p).
    rest: { p: [0.188842605, -0.13821852, -0.5760097075], r: [0.0842309, -1.5068515578, -0.1100114771] },
    start: { p: [0.235, -0.42, -0.48], r: [0.04, -1.5068515578, -0.1100114771] },
    scale: 0.25, fov: 44.40595, reference: 'uzi-viewmodel.png',
    sway: { walkSprint: 0.38, look: 0.32 },
    view: { kickBack: 0.022, kickUp: 0.006, kickRight: 0.003, kickRotX: 0.063, kickRotZ: -0.016,
      stiffness: 1950, damping: 51, impulse: 162 },
    eject: [0.25, 0.15, 0.25],
  },
};
const gunViewScene = new THREE.Scene();
const gunViewCamera = new THREE.PerspectiveCamera(GUN_VIEW_POSES.rifle.fov, window.innerWidth / window.innerHeight, 0.01, 10);
gunViewScene.add(gunViewCamera);
// Fixed neutral studio fill, independent of the island's clock. This keeps
// the dark authored metals and coloured wiring readable like the reference.
gunViewScene.add(new THREE.HemisphereLight(0xf2f5ff, 0xa89a8b, 1.85));
const gunViewAmbient = new THREE.AmbientLight(0xffffff, 0.55);
gunViewScene.add(gunViewAmbient);
const gunViewKey = new THREE.DirectionalLight(0xfff4e2, 2.0);
gunViewKey.position.set(-1.1, 1.5, 1.8);
gunViewScene.add(gunViewKey);
const gunViewFill = new THREE.DirectionalLight(0xcddbff, 0.85);
gunViewFill.position.set(1.8, 0.4, 0.8);
gunViewScene.add(gunViewFill);
// Transient muzzle smoke lives in camera-local overlay space; ejected brass is
// a real world-space mesh and therefore lives in the main scene.
const gunFxGroup = new THREE.Group();
gunViewCamera.add(gunFxGroup);
function isGunViewId(id) { return id === 'rifle' || id === 'uzi'; }
const VM_REST = { p: [0.312, -0.085, -0.55], r: [0.13, -1.53, 0.075] };
const VM_START = { p: [0.36, -0.95, -0.32], r: [-1.2, -1.53, 0.05] };
let vmMesh = null;
let vmId = null;
let vmT = 1;
let vmBowArrow = null; // nocked-arrow aiming overlay (direct camera child)
// Locomotion sway (walk bob). It is a viewmodel-only additive offset on top
// of the rest/swing pose, so the item stays attached to the camera and keeps
// its normal resting pose whenever the player stands still.
const VM_SWAY = {
  walkRate: 8.4,        // rad/s: comfortable walking cadence (~1.34 Hz)
  sprintRate: 13.6,     // rad/s: noticeably quicker sprint cadence (~2.16 Hz)
  walkAmp: { x: 0.018, y: 0.014, z: 0.004, rx: 0.012, ry: 0.006, rz: 0.028 },
  sprintAmp: { x: 0.030, y: 0.024, z: 0.007, rx: 0.020, ry: 0.010, rz: 0.046 },
  phase: 0,             // advances only while moving / fading out
  blend: 0,             // smoothed 0..1 locomotion amount
  sprintMix: 0,         // smoothed 0..1 walk-to-sprint character blend
  rate: 0,              // current angular rate, for diagnostics
  offset: { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0 },
};
// Camera-look sway. Turning the view lags the held item behind the head:
// looking right translates it left on screen, and looking left translates it
// right. The steady offset is proportional to camera angular velocity, from
// zero up to ±max at the 90°/s reference; faster turns clamp at the maximum.
// Vertical pitch gets the matching opposite-direction Y response. Both the
// measured angular velocity and the offset are low-pass filtered so a quick
// turn ramps in smoothly and the item eases back to its default pose on stop.
const VM_LOOK = {
  ref: Math.PI / 2,      // 90 degrees per second = full reference sway
  maxX: 0.075,           // camera-local metres at 90°/s (moving right => -X)
  maxY: 0.045,           // camera-local metres for pitch at 90°/s
  velTau: 0.035,         // seconds: angular-velocity smoothing
  offsetTau: 0.05,       // seconds: viewmodel sway easing
  maxMeasured: Math.PI * 4, // ignore absurd single-frame teleport spikes beyond 720°/s
  yawVel: 0, pitchVel: 0, rawYawVel: 0, rawPitchVel: 0,
  targetX: 0, targetY: 0, x: 0, y: 0,
  prevYaw: null, prevPitch: null,
};
// ---- Torch: local lit state and a fixed warm light pool -------------------
// The starter torch is off whenever it is first equipped. RMB toggles it while
// it is the held item; switching away or dying turns it off again. The light
// pool is created here (stage 09 loads before stage 13 warms the renderer's
// shaders) and stays in the scene at intensity 0: toggling only moves/changes
// pool lights, never adds or removes one, so no material recompiles on a
// torch click. Slot 0 follows the local player's torch; the rest follow the
// nearest lit remote players' torch tips.
const TORCH_LIGHT_RADIUS = globalThis.DustRules.TORCH_LIGHT_RADIUS;
const TORCH_LIGHT_POOL_SIZE = DUST_QUALITY.lowEnd ? 2 : 8;
const TORCH_LOCAL_INTENSITY = 2.85;
const TORCH_REMOTE_INTENSITY = 2.55;
const TORCH_LIGHT_COLOR = 0xffa24d;
const TORCH_LIGHT_DECAY = 1.6;
const torchLightPool = [];
for (let i = 0; i < TORCH_LIGHT_POOL_SIZE; i++) {
  const light = new THREE.PointLight(TORCH_LIGHT_COLOR, 0, TORCH_LIGHT_RADIUS, TORCH_LIGHT_DECAY);
  light.name = 'torch-light-pool-' + i;
  light.position.set(0, 1.5, 0);
  light.castShadow = false;
  light.userData.torchLightSlot = i;
  scene.add(light);
  torchLightPool.push(light);
}
let torchLit = false;
let torchMesh = null; // equipped first-person torch group (userData.torch = { flame, ember })
let torchLightTime = 0;
let torchLitPublished = false; // last lit state sent to the room (avoids per-frame publishes)
const _torchPos = new THREE.Vector3();
const _torchDir = new THREE.Vector3();
const _torchUp = new THREE.Vector3();
const _torchRemote = []; // reusable scratch: [{ id, x, y, z, d2, phase }]
// Per-item viewmodel poses. The axe keeps its original constants above; the
// bow rests low across the bottom-right like bow-resting.png, then raises and
// cants diagonally into the drawn pose inspired by bow-aiming.png.
// Task 6: the resting carry pose sits slightly lower on screen (Y lowered
// from -0.215 to -0.25, about 31 px down at the default FOV). Aim/start poses
// are unchanged.
// Rest: keep the same screen-space handle axis as before, roll a little around
// that axis so the string rises and the bow lies flatter, then drop the whole
// viewmodel lower so it blocks less of the scene.
const VM_BOW_REST = { p: [0.25, -0.34, -0.56], r: [-0.1871, -0.4338, -1.2459] };
const VM_BOW_START = { p: [0.34, -0.78, -0.42], r: [0.05, -0.35, -1.08] };
// Aim: the bow plane is almost broadside to the eye and closer (z -0.357),
// rotated so local +Z points back along the arrow. Its mid-handle projects to
// (0.155, -0.17, -0.34) camera-local; the drawn string nock is 0.1495 m behind
// it and both lie exactly on the ray from the bow to the fixed aiming tip.
const VM_BOW_AIM = { p: [0.16722, -0.14418, -0.36737], r: [0.2228, 0.19557, -0.02195] };
const VM_BOW_AIM_SCALE = 0.23;
const BOW_AIM_TIP_Z = 1.0; // camera-local aim tip: straight through screen centre
// Starter rock and torch carry poses. Both builders use the same "head at
// origin, haft down" tool frame as the axe; these keep the stone and the
// flame clear of the crosshair and sit slightly lower than the axe so the
// world stays readable while holding them.
ITEM_VIEWMODEL_POSES.rock = { rest: { p: [0.335, -0.175, -0.56], r: [0.13, -1.49, 0.085] } };
ITEM_VIEWMODEL_POSES.torch = { rest: { p: [0.30, -0.175, -0.555], r: [0.10, -1.47, 0.07] } };
// Bow gameplay state. `chambered` is the imaginary size-one magazine; taking
// an arrow out of the inventory happens when RMB starts a pull, and firing
// empties the chamber. Releasing RMB early cancels the draw but keeps the
// already-chambered arrow for the next pull instead of consuming another.
const BOW = {
  drawTime: 1.0,      // seconds from RMB down to fully drawn/ready
  chambered: 0,       // 0 or 1: size-one bow magazine
  drawing: false,     // RMB is held and the string is being pulled
  drawT: 0,           // seconds accumulated in the current pull
  ready: false,       // pull has reached full draw
  rmbHeld: false,
  shots: 0,
  lastShotAge: 0,
  magazineSize: 1,
  returnT: 0,         // 0..1 phase of the smooth post-draw/after-shot lowering
  returnTime: 0.35,   // seconds to ease from the aimed pose back to the resting pose
};
// Temporary rotation used to keep the arm body-fixed while the head free-looks.
const _vmAltAxis = new THREE.Vector3();
const _vmAltQ = new THREE.Quaternion();

function updateViewmodelSway(dt) {
  const hspeed = Math.hypot(vel.x, vel.z);
  const moving = onGround && hspeed > 0.2;
  // Reach full sway at normal walking pace; sprinting changes the cadence and
  // the amplitude rather than merely stretching the same animation.
  const targetBlend = moving ? THREE.MathUtils.clamp(hspeed / WALK_SPEED, 0, 1) : 0;
  const targetSprint = moving && playerSprinting && hspeed > WALK_SPEED * 0.9 ? 1 : 0;
  const ease = 1 - Math.exp(-dt * 9);
  VM_SWAY.blend += (targetBlend - VM_SWAY.blend) * ease;
  VM_SWAY.sprintMix += (targetSprint - VM_SWAY.sprintMix) * (1 - Math.exp(-dt * 6));
  if (VM_SWAY.blend < 1e-4) VM_SWAY.blend = 0;
  if (VM_SWAY.sprintMix < 1e-4) VM_SWAY.sprintMix = 0;
  VM_SWAY.rate = THREE.MathUtils.lerp(VM_SWAY.walkRate, VM_SWAY.sprintRate, VM_SWAY.sprintMix);
  if (moving || VM_SWAY.blend > 0) VM_SWAY.phase += dt * VM_SWAY.rate;

  const m = VM_SWAY.sprintMix, a = VM_SWAY.blend, p = VM_SWAY.phase;
  const x = THREE.MathUtils.lerp(VM_SWAY.walkAmp.x, VM_SWAY.sprintAmp.x, m);
  const y = THREE.MathUtils.lerp(VM_SWAY.walkAmp.y, VM_SWAY.sprintAmp.y, m);
  const z = THREE.MathUtils.lerp(VM_SWAY.walkAmp.z, VM_SWAY.sprintAmp.z, m);
  const rx = THREE.MathUtils.lerp(VM_SWAY.walkAmp.rx, VM_SWAY.sprintAmp.rx, m);
  const ry = THREE.MathUtils.lerp(VM_SWAY.walkAmp.ry, VM_SWAY.sprintAmp.ry, m);
  const rz = THREE.MathUtils.lerp(VM_SWAY.walkAmp.rz, VM_SWAY.sprintAmp.rz, m);
  // A figure-eight: one side-to-side cycle per stride, two vertical dips with
  // matching roll/pitch so the axe rocks naturally with the shoulders.
  const s1 = Math.sin(p), s2 = Math.sin(p * 2);
  VM_SWAY.offset.x = s1 * x * a;
  VM_SWAY.offset.y = s2 * y * a;
  VM_SWAY.offset.z = s1 * z * a;
  VM_SWAY.offset.rx = s2 * rx * a;
  VM_SWAY.offset.ry = s1 * ry * a;
  VM_SWAY.offset.rz = s1 * rz * a;
}

function updateViewmodelLookSway(dt) {
  if (VM_LOOK.prevYaw === null) {
    VM_LOOK.prevYaw = yaw;
    VM_LOOK.prevPitch = pitch;
  }
  const dyaw = wrapPi(yaw - VM_LOOK.prevYaw);
  const dpitch = pitch - VM_LOOK.prevPitch;
  VM_LOOK.prevYaw = yaw;
  VM_LOOK.prevPitch = pitch;
  if (dt <= 0) return;

  const lim = VM_LOOK.maxMeasured;
  // `yaw` is the body facing; during Alt free-look only headYaw changes, so the
  // arm correctly sees no turn and stays body-fixed (task 2).
  const rawYawVel = THREE.MathUtils.clamp(dyaw / dt, -lim, lim);
  // Pitch only drives the arm while head and body are aligned. During Alt's
  // independent head look the extra motion belongs to the head, not the arm.
  const aligned = Math.abs(wrapPi(headYaw - yaw)) < 1e-4;
  const rawPitchVel = aligned ? THREE.MathUtils.clamp(dpitch / dt, -lim, lim) : 0;
  VM_LOOK.rawYawVel = rawYawVel;
  VM_LOOK.rawPitchVel = rawPitchVel;

  const kv = 1 - Math.exp(-dt / VM_LOOK.velTau);
  VM_LOOK.yawVel += (rawYawVel - VM_LOOK.yawVel) * kv;
  VM_LOOK.pitchVel += (rawPitchVel - VM_LOOK.pitchVel) * kv;
  // Negative yaw velocity is a turn to the right, which pushes the item left
  // (negative camera-local X); a left turn is positive and pushes it right.
  // Positive pitch velocity is looking up, so negate to push the item down.
  VM_LOOK.targetX = VM_LOOK.maxX * THREE.MathUtils.clamp(VM_LOOK.yawVel / VM_LOOK.ref, -1, 1);
  VM_LOOK.targetY = -VM_LOOK.maxY * THREE.MathUtils.clamp(VM_LOOK.pitchVel / VM_LOOK.ref, -1, 1);
  const ko = 1 - Math.exp(-dt / VM_LOOK.offsetTau);
  VM_LOOK.x += (VM_LOOK.targetX - VM_LOOK.x) * ko;
  VM_LOOK.y += (VM_LOOK.targetY - VM_LOOK.y) * ko;
  // Once the camera has been still long enough, settle to exact zero rather
  // than leaving an imperceptible asymptotic residue.
  if (Math.abs(VM_LOOK.yawVel) < 1e-4 && Math.abs(VM_LOOK.pitchVel) < 1e-4 &&
      Math.abs(VM_LOOK.x) < 2e-4 && Math.abs(VM_LOOK.y) < 2e-4) {
    VM_LOOK.yawVel = 0; VM_LOOK.pitchVel = 0; VM_LOOK.x = 0; VM_LOOK.y = 0;
    VM_LOOK.targetX = 0; VM_LOOK.targetY = 0;
  }
}

function prepareViewmodelObj(obj, baseOrder) {
  obj.traverse((o) => {
    if (o.isMesh) {
      o.material = o.material.clone();
      // Models built as real solid multi-part props (logs, rolled blueprint,
      // lit ore chunks, and the held axe/pickaxe/bow) keep depth testing and
      // writes so near surfaces correctly obscure far ones. Always-on-top
      // ordering made the bow's wrapped bands/string show through the grip and
      // similarly x-rayed the axe and pickaxe; only legacy models without the
      // explicit vmDepthTest contract retain that old ordering. (The separate
      // nocked-arrow aiming overlay stays on top so its reticle tip is never
      // hidden behind the bow limb during a draw.)
      const keepDepth = o.userData.vmDepthTest === true;
      // Translucent self-lit pieces (the torch flame tongue and its bright
      // core) author depthWrite=false so the core stays visible through the
      // outer flame; keep that even though they depth-test against the world.
      const authoredNoWrite = o.material.transparent === true && o.material.depthWrite === false;
      o.material.depthTest = keepDepth;
      o.material.depthWrite = keepDepth && !authoredNoWrite;
      // Models with vmOrder keep the exact historical mapping. An explicit
      // authored renderOrder without vmOrder (torch flame 6 / core 7) is added
      // on top of the base order so its layering survives preparation.
      const authoredOrder = o.userData.vmOrder !== undefined
        ? (o.userData.vmOrder || 0) : Math.max(0, o.renderOrder || 0);
      o.renderOrder = baseOrder + authoredOrder;
    }
  });
}

// ---- Outside darkness for every held viewmodel ---------------------------
// Tools and the bow live under the world's day/night lights, but their close
// camera framing can still read bright at midnight. Firearms are rendered in
// a separate fixed-studio overlay, so they need explicit synchronization.
// Scale each viewmodel's own cloned albedo/emissive (never shared world
// materials) toward a cool moonlit value as worldNightAmount rises. Sprites
// (muzzle flash, smoke), tracers and HUD are deliberately not part of this.
const VIEWMODEL_NIGHT_TINT = Object.freeze({ r: .24, g: .28, b: .38 });
function tintViewmodelObject(root, r, g, b) {
  if (!root) return;
  root.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    // Self-lit pieces (the torch flame, core, ember and coals) opt out of the
    // night tint so the fire stays warm and readable after dark. Stage 07
    // flags the mesh userData (and materials, which survive the equip clone).
    if (o.userData && o.userData.noNightTint) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    for (const mat of mats) {
      if (!mat || !mat.color) continue;
      if (mat.userData && mat.userData.noNightTint) continue;
      if (!mat.userData.vmNightBase) {
        mat.userData.vmNightBase = { color: mat.color.clone(),
          emissive: mat.emissive ? mat.emissive.clone() : null, emissiveIntensity: mat.emissiveIntensity };
      }
      const base = mat.userData.vmNightBase;
      mat.color.setRGB(base.color.r * r, base.color.g * g, base.color.b * b);
      if (mat.emissive && base.emissive) {
        mat.emissive.setRGB(base.emissive.r * r, base.emissive.g * g, base.emissive.b * b);
        if (Number.isFinite(base.emissiveIntensity)) mat.emissiveIntensity = base.emissiveIntensity;
      }
      mat.needsUpdate = false; // only uniform/color data changed; no shader recompile
    }
  });
}
function applyViewmodelNightLighting() {
  const n = THREE.MathUtils.clamp(Number(worldNightAmount) || 0, 0, 1);
  const r = 1 - (1 - VIEWMODEL_NIGHT_TINT.r) * n;
  const g = 1 - (1 - VIEWMODEL_NIGHT_TINT.g) * n;
  const b = 1 - (1 - VIEWMODEL_NIGHT_TINT.b) * n;
  tintViewmodelObject(vmMesh, r, g, b);
  tintViewmodelObject(vmBowArrow, r, g, b);
}

// Camera-local position of the string nock at the full-draw aim pose. The
// nocked-arrow overlay is sized so its point lands exactly at screen centre
// when the bow reaches this pose.
function bowAimNockCameraLocal() {
  const q = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(VM_BOW_AIM.r[0], VM_BOW_AIM.r[1], VM_BOW_AIM.r[2], 'XYZ'));
  return new THREE.Vector3(BOW_BELLY_X, 0, BOW_NOCK_DRAWN_Z).multiplyScalar(VM_BOW_AIM_SCALE).applyQuaternion(q).add(new THREE.Vector3(VM_BOW_AIM.p[0], VM_BOW_AIM.p[1], VM_BOW_AIM.p[2]));
}

function equipViewmodel(id) {
  if (id === vmId) return;
  // Torch: every equip starts off and switching away extinguishes it. Both
  // directions publish the off state if it was lit and hide the flame at once;
  // the light pool is driven from torchLit every frame in updateTorchLights().
  if (vmId === 'torch' || id === 'torch') {
    if (torchLit) setTorchLit(false);
    const prevTorch = torchMesh && torchMesh.userData && torchMesh.userData.torch;
    if (prevTorch && prevTorch.flame) prevTorch.flame.visible = false;
  }
  if (vmId === 'bow' && id !== 'bow') {
    // Holstering the bow cancels the pull; a chambered arrow stays in the
    // imaginary size-one magazine until it is actually fired.
    BOW.drawing = false; BOW.drawT = 0; BOW.ready = false; BOW.rmbHeld = false;
  }
  if (isGunViewId(vmId) && id !== vmId) cancelGunActions();
  if (id === 'bow') BOW.returnT = 0; // a freshly equipped bow raises from its normal start pose
  vmId = id;
  if (vmMesh) { vmGroup.remove(vmMesh); vmMesh = null; }
  torchMesh = null;
  if (vmBowArrow) vmBowArrow.visible = false;
  const toolViewId = id === 'stone_axe' || id === 'stone_pickaxe' || id === 'rock' || id === 'torch';
  if (!id || (id !== 'axe' && id !== 'bow' && id !== 'pickaxe' && id !== 'hammer' && !toolViewId && !isGunViewId(id) && !ITEM_VIEWMODEL_BUILDERS[id])) { vmGroup.visible = false; return; }
  if (id === 'axe') {
    vmMesh = buildAxeMesh(0.187);
  } else if (id === 'stone_axe') {
    // Same extruded axe silhouette as the metal original, stone head palette.
    vmMesh = typeof buildAxeMesh === 'function' ? buildAxeMesh(0.187, 'stone') : null;
  } else if (id === 'pickaxe') {
    vmMesh = buildPickaxeMesh(0.187);
  } else if (id === 'stone_pickaxe') {
    vmMesh = typeof buildPickaxeMesh === 'function' ? buildPickaxeMesh(0.187, 'stone') : null;
  } else if (id === 'rock') {
    // Bare hand cobble (~1.8 model units wide): 0.11 keeps the rock hand-sized
    // (~0.20 m across) instead of filling the right third of the screen; the
    // rest pose below sits it right/down clear of the crosshair.
    vmMesh = typeof buildRockToolMesh === 'function' ? buildRockToolMesh(0.11) : null;
  } else if (id === 'torch') {
    vmMesh = typeof buildTorchMesh === 'function' ? buildTorchMesh(0.187) : null;
    torchMesh = vmMesh || null;
    if (torchMesh && torchMesh.userData && torchMesh.userData.torch) {
      const torch = torchMesh.userData.torch;
      if (torch.flame) torch.flame.visible = false; // a fresh torch always starts unlit
      if (torch.ember) torch.ember.visible = true;
    }
  } else if (id === 'hammer') {
    vmMesh = buildHammerMesh(0.187);
  } else if (id === 'bow') {
    vmMesh = buildBowMesh(1);
    if (!vmBowArrow) {
      vmBowArrow = buildArrowMesh(1);
      prepareViewmodelObj(vmBowArrow, 30);
      camera.add(vmBowArrow);
    }
    const n1 = bowAimNockCameraLocal();
    const arrowLen = new THREE.Vector3(0, 0, -BOW_AIM_TIP_Z).sub(n1).length();
    vmBowArrow.scale.setScalar(arrowLen / 1.1);
    vmBowArrow.visible = false;
  } else if (isGunViewId(id)) {
    vmMesh = gunModels.create(id);
    GUN_AUDIO.preload(); // fetch/decode the matching authored WAV while the raise animation plays
  } else {
    const def = ITEM_VIEWMODEL_BUILDERS[id];
    if (def.kind === 'operator') vmMesh = operatorBuildFpModel(id);
    else if (def.kind === 'resource') vmMesh = buildResourceItemMesh(id, def.scale);
    else if (def.kind === 'wood') vmMesh = buildWoodBundleMesh(def.scale);
    else if (def.kind === 'blueprint') vmMesh = buildBlueprintMesh(def.scale);
    else if (def.kind === 'furnace') vmMesh = buildFurnaceModel({ scale: def.scale }).root;
    else if (def.kind === 'bandage') vmMesh = buildBandageMesh(def.scale);
    else if (def.kind === 'c4') vmMesh = buildC4Mesh(def.scale);
    else if (def.kind === 'berries') vmMesh = buildBerriesMesh(def.scale);
    else if (def.kind === 'chest') {
      vmMesh = buildChestModel(def.chestKind || id, {}).root;
      vmMesh.scale.setScalar(def.scale);
    }
  }
  if (!vmMesh) { torchMesh = null; vmGroup.visible = false; return; }
  prepareViewmodelObj(vmMesh, 10);
  if (isGunViewId(id)) {
    gunViewCamera.add(vmGroup); // keep vmGroup's local pose; only the projection camera changes
    gunViewCamera.fov = GUN_VIEW_POSES[id].fov;
    gunViewCamera.aspect = window.innerWidth / window.innerHeight;
    gunViewCamera.updateProjectionMatrix();
  } else if (vmGroup.parent !== camera) {
    camera.add(vmGroup);
  }
  vmGroup.add(vmMesh);
  vmGroup.visible = true;
  vmT = 0; // play the raise-into-view animation
  applyViewmodelNightLighting(); // equip can happen between frames; never show a daytime-bright item at night
  // The dedicated four-tick gun reticle swaps in as soon as the firearm is
  // equipped, without waiting for an unrelated pointer-lock/overlay change.
  syncOverlay();
}

function updateViewmodel(dt) {
  // Track/decay the sway state even while a non-model item (e.g. the building
  // plan) is equipped, so switching back to the axe never resumes stale lag.
  updateViewmodelLookSway(dt);
  updateViewmodelSway(dt);
  if (!vmMesh) return;
  const isBow = vmId === 'bow';
  const gunPose = isGunViewId(vmId) ? GUN_VIEW_POSES[vmId] : null;
  const customPose = ITEM_VIEWMODEL_POSES[vmId];
  const rest = isBow ? VM_BOW_REST : gunPose ? gunPose.rest : customPose ? customPose.rest : VM_REST;
  const start = isBow ? VM_BOW_START : gunPose ? gunPose.start : customPose ? (customPose.start || VM_START) : VM_START;
  if (vmT < 1) {
    vmT = Math.min(1, vmT + dt / 0.22);
    const e = 1 - Math.pow(1 - vmT, 3); // ease-out
    vmGroup.position.set(
      start.p[0] + (rest.p[0] - start.p[0]) * e,
      start.p[1] + (rest.p[1] - start.p[1]) * e,
      start.p[2] + (rest.p[2] - start.p[2]) * e
    );
    vmGroup.rotation.set(
      start.r[0] + (rest.r[0] - start.r[0]) * e,
      start.r[1] + (rest.r[1] - start.r[1]) * e,
      start.r[2] + (rest.r[2] - start.r[2]) * e
    );
  } else {
    vmGroup.position.set(rest.p[0], rest.p[1], rest.p[2]);
    vmGroup.rotation.set(rest.r[0], rest.r[1], rest.r[2]);
  }
  if (isBow) {
    // While drawing, the aim blend follows the pull. After firing or releasing
    // the pull, returnT carries the pose smoothly back to rest over returnTime
    // instead of dropping drawT to zero and snapping the model down at once.
    let raw = 0;
    if (BOW.drawing) {
      raw = THREE.MathUtils.clamp(BOW.drawT / BOW.drawTime, 0, 1);
      if (BOW.returnT > 0) BOW.returnT = Math.max(0, BOW.returnT - dt / BOW.returnTime);
    } else if (BOW.returnT > 0) {
      BOW.returnT = Math.max(0, BOW.returnT - dt / BOW.returnTime);
    }
    if (BOW.returnT < 1e-7) BOW.returnT = 0;
    const phase = Math.max(raw, BOW.returnT);
    const ep = phase * phase * (3 - 2 * phase);
    if (ep > 0) {
      // Raise from the resting carry pose into the diagonal full-draw pose.
      vmGroup.position.set(
        THREE.MathUtils.lerp(rest.p[0], VM_BOW_AIM.p[0], ep),
        THREE.MathUtils.lerp(rest.p[1], VM_BOW_AIM.p[1], ep),
        THREE.MathUtils.lerp(rest.p[2], VM_BOW_AIM.p[2], ep));
      vmGroup.rotation.set(
        THREE.MathUtils.lerp(rest.r[0], VM_BOW_AIM.r[0], ep),
        THREE.MathUtils.lerp(rest.r[1], VM_BOW_AIM.r[1], ep),
        THREE.MathUtils.lerp(rest.r[2], VM_BOW_AIM.r[2], ep));
    }
    const bowData = vmMesh.userData.bow;
    setBowString(vmMesh, ep);
    if (vmBowArrow) {
      const show = BOW.drawing && BOW.chambered > 0;
      vmBowArrow.visible = show;
      if (show) {
        // Ideal (unswayed) camera-local nock of the string, then point the
        // fixed-length arrow from it along the ray toward the screen-centre
        // aim tip. At full draw that ray is exactly |arrow| long, so tip = T.
        const nockCam = bowData.nockLocal.clone().multiplyScalar(vmGroup.scale.x).applyQuaternion(vmGroup.quaternion).add(vmGroup.position);
        const aimTip = new THREE.Vector3(0, 0, -BOW_AIM_TIP_Z);
        const dir = aimTip.clone().sub(nockCam);
        if (dir.lengthSq() < 1e-10) dir.set(0, 0, -1);
        dir.normalize();
        const arrowLen = vmBowArrow.scale.x * 1.1;
        vmBowArrow.position.copy(nockCam).addScaledVector(dir, arrowLen * 0.5);
        vmBowArrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
      }
    }
    // Scale the whole bow about its posed origin only as it comes up on aim;
    // the arrow overlay is already sized independently so its tip stays fixed.
    const bowScale = THREE.MathUtils.lerp(1, VM_BOW_AIM_SCALE, ep);
    vmGroup.scale.setScalar(bowScale);
  }
  if (gunPose) {
    vmGroup.scale.setScalar(gunPose.scale);
    const k = Number(GUN.viewKick) || 0; // spring position updated by updateGun()
    vmGroup.position.x += k * gunPose.view.kickRight;
    vmGroup.position.y += k * gunPose.view.kickUp;
    vmGroup.position.z += k * gunPose.view.kickBack; // toward the eye
    vmGroup.rotation.x += k * gunPose.view.kickRotX; // muzzle flips upward
    vmGroup.rotation.z += k * gunPose.view.kickRotZ;
  } else if (!isBow) vmGroup.scale.set(1, 1, 1);
  if (!gunPose && swingT >= 0 && SWING_ANIM[swingTool]) {
    // Task 6: the whole held tool lunges from the right through screen centre
    // with its head right on the crosshair at the hit frame (see swingPose).
    const pose = swingPose(swingTool, THREE.MathUtils.clamp(swingT, 0, 1));
    vmGroup.position.set(pose.p[0], pose.p[1], pose.p[2]);
    vmGroup.rotation.set(pose.r[0], pose.r[1], pose.r[2]);
    vmGroup.scale.set(pose.s[0], pose.s[1], pose.s[2]);
  }
  // Firearms are held tighter than tools/bows: their locomotion/sprint sway
  // and look-lag offsets use the per-gun damping multipliers below. Other
  // held items keep the full original sway unchanged.
  const swayScale = gunPose ? gunPose.sway.walkSprint : 1;
  const lookScale = gunPose ? gunPose.sway.look : 1;
  vmGroup.position.x += VM_SWAY.offset.x * swayScale + VM_LOOK.x * lookScale;
  vmGroup.position.y += VM_SWAY.offset.y * swayScale + VM_LOOK.y * lookScale;
  vmGroup.position.z += VM_SWAY.offset.z * swayScale;
  vmGroup.rotation.x += VM_SWAY.offset.rx * swayScale;
  vmGroup.rotation.y += VM_SWAY.offset.ry * swayScale;
  vmGroup.rotation.z += VM_SWAY.offset.rz * swayScale;
  // Alt free-look turns only the head; the arm holding the item belongs to the
  // body. vmGroup is parented to the camera for screen-space rendering, so
  // when the head is turned away from the body counter-rotate the viewmodel
  // about the world-up axis, expressed in camera-local coordinates. This is
  // the exact rigid counter-rotation of the camera's extra head yaw (including
  // during the release ease), keeping the item's world position and
  // orientation fixed relative to the stationary torso. At full free-look the
  // axe therefore swings out of view instead of remaining glued to the screen.
  const altOff = wrapPi(headYaw - yaw);
  if (Math.abs(altOff) > 1e-7) {
    // Camera-local direction of world +Y for a YXZ camera pitched by `pitch`.
    _vmAltAxis.set(0, Math.cos(pitch), -Math.sin(pitch));
    _vmAltQ.setFromAxisAngle(_vmAltAxis, -altOff);
    vmGroup.position.applyQuaternion(_vmAltQ);
    vmGroup.quaternion.premultiply(_vmAltQ);
  }
  // The nocked-arrow overlay is a direct camera child so its tip can land on
  // the exact centre pixel. During Alt's head-only look the arm leaves the
  // view, so hide the aiming overlay rather than leaving it floating.
  if (isBow && vmBowArrow && Math.abs(altOff) > 1e-5) vmBowArrow.visible = false;
}

// ---- Torch lit state, RMB toggle and light-pool follower -------------------
// Everything that can toggle or extinguish the torch funnels through
// setTorchLit(): it flips the local state, shows/hides the authored flame,
// publishes the change to the room and is the sink for server refusals
// (stage 17-loop's player:torch handler calls torchAPI.setLit(false)).
function torchGameplayControlsAvailable() {
  if (typeof hasPointerControl === 'function' && !hasPointerControl()) return false;
  if (typeof invOpen !== 'undefined' && invOpen) return false;
  if (typeof optionsOpen !== 'undefined' && optionsOpen) return false;
  if (typeof playerDead !== 'undefined' && playerDead) return false;
  if (typeof BUILD !== 'undefined' && BUILD && (BUILD.mode === 'build' || BUILD.radialOpen)) return false;
  if (typeof chatOpen !== 'undefined' && chatOpen) return false;
  if (typeof craftOpen !== 'undefined' && craftOpen) return false;
  if (typeof furnaceOpen !== 'undefined' && furnaceOpen) return false;
  if (typeof furnaceRadialOpen !== 'undefined' && furnaceRadialOpen) return false;
  if (typeof backpackOpen !== 'undefined' && backpackOpen) return false;
  if (typeof chestOpen !== 'undefined' && chestOpen) return false;
  if (typeof codePadOpen !== 'undefined' && codePadOpen) return false;
  if (typeof codeLockRadialOpen !== 'undefined' && codeLockRadialOpen) return false;
  if (typeof deployOverlayOpen === 'function' && deployOverlayOpen()) return false;
  return true;
}

function publishLocalTorchState() {
  const online = !!(typeof MP !== 'undefined' && MP && MP.online);
  if (!online || (typeof applyingRemote !== 'undefined' && applyingRemote)) return false;
  if (typeof MP.publishTorch !== 'function') return false;
  MP.publishTorch(!!torchLit);
  torchLitPublished = !!torchLit;
  return true;
}

// Single write path for the local lit state. A torch can only be lit while it
// is the equipped item with a live mesh, so any other state forces it off.
// Only an actual state flip publishes, which keeps equip/death/server-echo
// paths from spamming the room.
function setTorchLit(on) {
  const next = !!on && vmId === 'torch' && !!torchMesh;
  const was = torchLit;
  torchLit = next;
  const torch = torchMesh && torchMesh.userData && torchMesh.userData.torch;
  if (torch) {
    if (torch.flame) torch.flame.visible = next;
    if (torch.ember) torch.ember.visible = true;
  }
  if (was !== next) publishLocalTorchState();
  return torchLit;
}

// Global alias kept for stage 17-loop's authoritative player:torch handler.
function setTorchLitState(on) { return setTorchLit(on); }

// RMB on the held torch. Gated exactly like the other active-item controls
// (bow draw, swing): requires pointer control and no blocking dialog/mode.
// Returns the new lit state (false also when the toggle was refused).
function toggleTorch() {
  if (vmId !== 'torch' || !torchMesh) return false;
  if (!torchGameplayControlsAvailable()) return torchLit;
  setTorchLit(!torchLit);
  return torchLit;
}

// Warm candle-like breathing: slow sway + quick crackle + a small flutter.
// Multiplies the base intensities into roughly 2.35-3.0 (local) at rest.
function torchLightFlicker(t, phase) {
  return 0.94 + 0.06 * Math.sin(t * 7.7 + phase * 1.7) + 0.035 * Math.sin(t * 19.3 + phase * 3.1) + 0.02 * Math.sin(t * 31.7 + phase * 0.7);
}

// World-space light anchor of the local torch: the flame mesh's world position
// (the burning head, ~0.1 m above the grip). updateWorldMatrix refreshes the
// camera -> vmGroup -> torch chain for this frame's pose without waiting for
// renderer.render(). Falls back to a camera-relative point if the model is
// missing its torch userData.
function localTorchLightWorldPosition(out) {
  const torch = torchMesh && torchMesh.userData && torchMesh.userData.torch;
  const anchor = torch && (torch.flame || torch.ember);
  if (anchor) {
    anchor.updateWorldMatrix(true, false);
    return out.setFromMatrixPosition(anchor.matrixWorld);
  }
  camera.getWorldDirection(_torchDir);
  _torchUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
  return out.copy(camera.position).addScaledVector(_torchDir, 0.55).addScaledVector(_torchUp, -0.07);
}

// Per-frame driver for the fixed torch light pool, called from the main loop.
// Slot 0 is the local player's torch; slots 1..N follow lit remote players
// (nearest first). Remote rows come from MP.remotePlayers and carry `.avatar`
// (BlockyPlayer) plus `.torchLit`; the BlockyPlayer's own torch state is used
// as a fallback so the light still follows if the row only forwards state.
function updateTorchLights(dt) {
  const step = Number.isFinite(dt) ? Math.max(0, Math.min(0.1, dt)) : 0;
  torchLightTime += step;
  const t = torchLightTime;
  // A lit torch is only valid while actually held by a living player, so any
  // path that skips equipViewmodel (death, forced unequip) still extinguishes
  // it and tells the room on the very next frame.
  if (torchLit && (vmId !== 'torch' || !torchMesh ||
      (typeof playerDead !== 'undefined' && playerDead))) setTorchLit(false);
  const online = !!(typeof MP !== 'undefined' && MP && MP.online);
  if (!online) torchLitPublished = false;
  else if (torchLitPublished !== torchLit && !(typeof applyingRemote !== 'undefined' && applyingRemote)) publishLocalTorchState();

  // Slot 0: local player's torch at its burning head.
  const local = torchLightPool[0];
  if (local) {
    if (torchLit && vmId === 'torch' && torchMesh) {
      localTorchLightWorldPosition(_torchPos);
      local.position.copy(_torchPos);
      local.intensity = TORCH_LOCAL_INTENSITY * torchLightFlicker(t, 0.37);
      local.userData.torchOwner = 'local';
    } else {
      local.intensity = 0;
      local.userData.torchOwner = null;
    }
  }

  // Remaining slots: the nearest lit remote players (one pool light each).
  _torchRemote.length = 0;
  let rows = null;
  try { rows = (typeof MP !== 'undefined' && MP && MP.remotePlayers) || null; } catch (e) { rows = null; }
  if (rows && torchLightPool.length > 1) {
    for (const row of rows) {
      if (!row || !row.avatar) continue;
      const av = row.avatar;
      if (row.alive === false) continue;
      if (av.root && av.root.visible === false) continue;
      const lit = row.torchLit === true ||
        (row.torchLit == null && (av.torchLit === true || av._torchLit === true));
      if (!lit) continue;
      let pos = null;
      if (typeof av.getTorchTipWorld === 'function') {
        try { pos = av.getTorchTipWorld(_torchPos); } catch (e) { pos = null; }
      }
      if (!pos) {
        // Non-BlockyPlayer fallback: above the replicated root position.
        pos = _torchPos.set(Number(row.x) || 0, (Number(row.y) || 0) + 1.5, Number(row.z) || 0);
      }
      const dx = pos.x - camera.position.x, dy = pos.y - camera.position.y, dz = pos.z - camera.position.z;
      let phase = 1.31;
      const idStr = String(row.id || '');
      for (let k = 0; k < idStr.length; k++) phase += idStr.charCodeAt(k) * 0.017;
      _torchRemote.push({ id: row.id || null, x: pos.x, y: pos.y, z: pos.z, d2: dx * dx + dy * dy + dz * dz, phase });
    }
    _torchRemote.sort((a, b) => a.d2 - b.d2);
  }
  for (let i = 1; i < torchLightPool.length; i++) {
    const light = torchLightPool[i];
    const entry = _torchRemote[i - 1];
    if (!entry) {
      light.intensity = 0;
      light.userData.torchOwner = null;
      continue;
    }
    light.position.set(entry.x, entry.y, entry.z);
    light.intensity = TORCH_REMOTE_INTENSITY * torchLightFlicker(t, entry.phase);
    light.userData.torchOwner = entry.id;
  }

  let litLights = 0;
  for (const light of torchLightPool) if (light.intensity > 0) litLights++;
  return { lit: torchLit, litLights, localIntensity: local ? local.intensity : 0 };
}

// Debug/API surface. Lead exposes this as window.__island.torch.
const torchAPI = {
  get lit() { return torchLit; },
  toggle: toggleTorch,
  setLit: setTorchLit,
  radius: TORCH_LIGHT_RADIUS,
  pool: torchLightPool,
  get localMesh() { return torchMesh; },
  get localIntensity() { const l = torchLightPool[0]; return l ? l.intensity : 0; },
  get litLights() { let n = 0; for (const l of torchLightPool) if (l.intensity > 0) n++; return n; },
  get published() { return torchLitPublished; },
  intensities: { local: TORCH_LOCAL_INTENSITY, remote: TORCH_REMOTE_INTENSITY },
  poolSize: TORCH_LIGHT_POOL_SIZE,
  flicker: torchLightFlicker,
};

function selectHotbar(i) {
  selected = THREE.MathUtils.clamp(i, 0, 5);
  renderSlots();
  const item = inv[HOTBAR_START + selected];
  if (item) {
    equipViewmodel(item.id);
    // The building plan toggles build mode on/off; any other item leaves it.
    if (item.id === 'build_plan') enterBuildMode();
    else exitBuildMode();
  } else {
    equipViewmodel(null);
    exitBuildMode();
  }
}
// Initial hotbar selection is performed by stage 17 after build-mode handlers
// (defined in a later stage) are available; see boot/deferred initialization.

// ---- Drag & drop, stack merge/split and shared stack-transfer helpers ------
// Inventory, chest, backpack and furnace stacks all follow the same rules:
//  * left-drag merges matching stacks (any leftover stays in the source slot
//    when the target fills) and otherwise moves/swaps as before;
//  * middle-drag splits the stack: the source keeps floor(n/2), the drag
//    carries ceil(n/2); only an empty or same-item destination accepts the
//    carried half, overflow returns to the source and dropping outside cancels;
//  * shift-click while a container is open auto-transfers without dragging.
let drag = null; // { slot } | { furnace, kind, index } | { backpack, slot } | { chest, slot } (+ split, carried)
let dragOverEl = null;

function stackMaxFor(id) { const def = ITEMS[id]; return (def && def.stack) || 1; }

// Adds up to `count` units of `id` to a fixed slot list: existing matching
// stacks first, then empty slots. Returns the leftover that did not fit.
function addStackToSlotList(slots, id, count) {
  let left = count;
  const max = stackMaxFor(id);
  for (let i = 0; i < slots.length && left > 0; i++) {
    const s = slots[i];
    if (s && s.id === id && s.count > 0 && s.count < max) {
      const add = Math.min(left, max - s.count);
      s.count += add; left -= add;
    }
  }
  for (let i = 0; i < slots.length && left > 0; i++) {
    if (slots[i]) continue;
    const add = Math.min(left, max);
    slots[i] = { id, count: add }; left -= add;
  }
  return left;
}

// Auto-place into the real inventory (matching stacks first, then hotbar-first
// empty slots via the existing addItem) and re-equip the held item if that
// filled or changed the selected hotbar slot.
function addItemAndSyncHeld(id, count) {
  const heldSlot = HOTBAR_START + selected;
  const before = inv[heldSlot] || null;
  addItem(id, count);
  if ((inv[heldSlot] || null) !== before) selectHotbar(selected);
}

// The selected hotbar slot is the source of truth for the held model. Any
// container transfer that touched it must re-run the normal equip path so the
// viewmodel can never keep showing an item that left the slot.
function syncHeldAfterTransfer(invIndex) {
  if (Number.isInteger(invIndex) && invIndex >= HOTBAR_START && invIndex - HOTBAR_START === selected) selectHotbar(selected);
}

// The stack a drag descriptor points at (null once the source slot was
// emptied by a split or a withdrawal).
function dragSourceStack(src) {
  if (!src) return null;
  if (src.furnace) {
    if (src.kind === 'fuel') return src.furnace.fuel;
    if (src.kind === 'ore') return src.furnace.ore[src.index] || null;
    if (src.kind === 'output') return src.furnace.output[src.index] || null;
    return null;
  }
  const slots = src.chest ? src.chest.items : src.backpack ? src.backpack.items : inv;
  return slots[src.slot] || null;
}
function setDragSourceStack(src, stack) {
  if (src.furnace) {
    if (src.kind === 'fuel') {
      if (stack) src.furnace.fuel = stack;
      else src.furnace.fuel = { id: 'wood', count: 0 };
    } else if (src.kind === 'ore') src.furnace.ore[src.index] = stack || null;
    else if (src.kind === 'output') src.furnace.output[src.index] = stack || null;
    return;
  }
  const slots = src.chest ? src.chest.items : src.backpack ? src.backpack.items : inv;
  slots[src.slot] = stack || null;
}

// Re-render whichever UI owns this drag source (and the held item when the
// source is the selected hotbar slot).
function renderTransferUIs(src) {
  if (src && src.chest) {
    // Always repaint the inventory too: when a panel is closing (cancel), its
    // own renderer returns early because the panel is already marked closed.
    renderSlots();
    if (typeof renderChestUI === 'function') renderChestUI();
    return;
  }
  if (src && src.backpack) {
    renderSlots();
    if (typeof renderBackpackUI === 'function') renderBackpackUI();
    return;
  }
  if (src && src.furnace) {
    renderSlots();
    if (typeof renderFurnaceUI === 'function') renderFurnaceUI();
    return;
  }
  if (src && src.slot !== undefined && src.slot >= HOTBAR_START && src.slot - HOTBAR_START === selected) selectHotbar(selected);
  else renderSlots();
}

function publishDragSource(src) {
  if (!src || typeof MP === 'undefined' || !MP || applyingRemote) return;
  if (src.furnace) { if (typeof MP.publishFurnace === 'function') MP.publishFurnace(src.furnace); }
  else if (src.chest) { if (typeof publishChestItems === 'function') publishChestItems(src.chest); }
  else if (src.backpack) { if (typeof publishBackpackItems === 'function') publishBackpackItems(src.backpack); }
}

// Show the picked-up drag ghost at the pointer immediately on mousedown,
// before any mousemove; the mousemove handler then keeps it under the cursor.
function positionDragGhost(e) {
  const x = e && Number.isFinite(e.clientX) ? e.clientX : (Number.isFinite(mouse.x) ? mouse.x : 0);
  const y = e && Number.isFinite(e.clientY) ? e.clientY : (Number.isFinite(mouse.y) ? mouse.y : 0);
  ghostEl.style.left = x + 'px';
  ghostEl.style.top = y + 'px';
}
function showDragGhost(id, e) {
  ghostEl.style.backgroundImage = 'url("' + ITEMS[id].iconUrl + '")';
  positionDragGhost(e);
  ghostEl.style.display = 'block';
}

// Middle-click: cut the stack in half and carry the upper half. The source
// keeps floor(n/2) (or its whole-unit equivalent in a burning firebox); the
// carried half lives on the drag descriptor (`carried`) until it is dropped.
function beginSplitDrag(src, e) {
  const stack = dragSourceStack(src);
  if (!stack || stack.count <= 0) return false;
  const fuel = !!(src.furnace && src.kind === 'fuel');
  const burning = !!(src.furnace && src.furnace.on);
  const whole = fuel ? Math.floor(stack.count + 1e-9) : stack.count;
  if (whole <= 0) return false;
  const carry = Math.ceil(whole / 2);
  const keep = whole - carry;
  const id = stack.id;
  src.fuelWasOn = false;
  if (fuel) {
    const rec = src.furnace;
    stack.count = Math.max(0, stack.count - carry);
    if (stack.count < 1 - 1e-9) stack.count = 0;
    // Taking every whole log out leaves the firebox empty; remember whether it
    // was burning so a cancelled/overflowing split can restore the lit state.
    if (stack.count <= 0 && rec.on) { src.fuelWasOn = true; rec.on = false; }
  } else {
    stack.count = keep;
    if (keep <= 0) setDragSourceStack(src, null);
  }
  src.split = true;
  src.splitInitial = carry;
  src.carried = { id, count: carry };
  // A burning furnace is advanced by authoritative server ticks every 50 ms.
  // Without publishing the split base, those ticks would overwrite the local
  // source with the server's still-unsplit stack mid-drag (which would then
  // duplicate the carried half when it is restored). Publish the split state
  // now when the furnace is on; a cancel/overflow re-publishes the restored
  // stack in restoreSplitCarry. An idle furnace sends no ticks, so its split
  // stays local until the drop is final (nothing is published mid-drag).
  src.splitPublished = false;
  renderTransferUIs(src);
  showDragGhost(id, e);
  if (src.furnace && burning && typeof publishDragSource === 'function') {
    src.splitPublished = true;
    publishDragSource(src);
  }
  return true;
}

// Put whatever is left of the carried half back into its source slot. Runs at
// the end of every drop (including cancel/overflow). When part of a container
// source already moved (and was published), publish the restored source again
// so the server converges on the exact same counts.
function restoreSplitCarry(src) {
  if (!src || !src.split) return 0;
  const carried = src.carried;
  src.split = false;
  const amount = carried && carried.count > 0 ? carried.count : 0;
  if (carried) carried.count = 0;
  if (amount > 0) {
    const id = carried.id;
    if (src.furnace && src.kind === 'fuel') {
      const rec = src.furnace;
      if (!rec.fuel) rec.fuel = { id, count: 0 };
      if (rec.fuel.id !== id) { rec.fuel.id = id; rec.fuel.count = 0; }
      rec.fuel.count += amount;
      if (src.fuelWasOn && !rec.on) { rec.on = true; rec.fuel.id = 'wood'; }
    } else {
      const cur = dragSourceStack(src);
      if (cur && cur.id === id) cur.count += amount;
      else if (!cur) setDragSourceStack(src, { id, count: amount });
      else if (!src.furnace && !src.chest && !src.backpack) addItem(id, amount);
      else if (src.chest) addStackToSlotList(src.chest.items, id, amount);
      else if (src.backpack) addStackToSlotList(src.backpack.items, id, amount);
      else {
        // Furnace ore/output slot was reused while dragging: put the half in a
        // free furnace slot of the same kind rather than losing it.
        const list = src.kind === 'ore' ? src.furnace.ore : src.furnace.output;
        const free = list.findIndex((s) => !s);
        if (free >= 0) list[free] = { id, count: amount };
      }
    }
  }
  delete src.fuelWasOn;
  renderTransferUIs(src);
  const moved = Math.max(0, (src.splitInitial || 0) - amount);
  if (moved > 0 || src.splitPublished) publishDragSource(src);
  delete src.splitPublished;
  return amount;
}

// Common entry point for every drag source (inventory, furnace, chest and
// backpack slots): register the drag, highlight the source and paint the ghost
// at the click point immediately.
function beginStackDrag(src, el, e, split) {
  const stack = dragSourceStack(src);
  if (!stack || stack.count <= 0) return false;
  drag = src;
  if (el) el.classList.add('drag-src');
  if (split) {
    if (beginSplitDrag(src, e)) return true;
    drag = null;
    if (el) el.classList.remove('drag-src');
    return false;
  }
  showDragGhost(stack.id, e);
  return true;
}

function startDrag(slot, e) {
  const stack = inv[slot];
  if (!stack || stack.count <= 0) return;
  beginStackDrag({ slot }, slotEls[slot], e, false);
}

// Inventory slot mousedown: shift-click while a container is open auto-
// transfers the stack; middle-drag splits it; left-drag merges/moves/swaps.
function handleInventorySlotMouseDown(slot, e) {
  const containerOpen = !!(chestOpen || furnaceOpen || backpackOpen);
  if (e.button === 0 && e.shiftKey && containerOpen) {
    if (inv[slot]) autoTransferInventorySlot(slot);
    return;
  }
  // Selecting a hotbar slot is unchanged for normal clicks (including empty
  // slots) so the held item follows the selected slot exactly as before.
  if (slot >= HOTBAR_START && e.button === 0) selectHotbar(slot - HOTBAR_START);
  if (!inv[slot]) return;
  if (!(invOpen || containerOpen)) return;
  if (e.button === 1) beginStackDrag({ slot }, slotEls[slot], e, true);
  else if (e.button === 0) beginStackDrag({ slot }, slotEls[slot], e, false);
}

// Shift-click auto-transfer target: the open container decides where the
// clicked inventory stack goes (chest/backpack storage, furnace fuel/ore).
function autoTransferInventorySlot(srcSlot) {
  if (!Number.isInteger(srcSlot) || srcSlot < 0 || srcSlot >= inv.length || !inv[srcSlot]) return 0;
  if (chestOpen) return autoTransferInventoryToChest(srcSlot);
  if (furnaceOpen) return autoTransferInventoryToFurnace(srcSlot);
  if (backpackOpen) return autoTransferInventoryToBackpack(srcSlot);
  return 0;
}

// Inventory -> inventory drop. `carried` is non-null only for a middle-click
// split: then only that half may move/merge into an empty or same-item slot
// (anything else is ignored and the mouseup finally block returns the half to
// its source). A normal left-drag merges same-item stacks while keeping any
// leftover in the source slot, otherwise swaps/moves as before. A full same-
// item target is a no-op — matching stacks never swap.
function dropInventoryOnInventorySlot(srcSlot, j, carried) {
  if (!Number.isInteger(j) || j < 0 || j >= inv.length) return false;
  if (carried) {
    if (j === srcSlot) {
      // Dropping the half back on its own slot simply recombines the stack.
      if (!inv[j]) inv[j] = { id: carried.id, count: carried.count };
      else if (inv[j].id === carried.id) inv[j].count += carried.count;
      else if (carried.count > 0) addItem(carried.id, carried.count);
      carried.count = 0;
    } else {
      const dst = inv[j];
      if (!dst || dst.id === carried.id) {
        const max = stackMaxFor(carried.id);
        const room = dst ? Math.max(0, max - dst.count) : max;
        const move = Math.min(carried.count, room);
        if (move > 0) {
          if (dst) dst.count += move; else inv[j] = { id: carried.id, count: move };
          carried.count -= move;
        }
      }
      // A different occupied item is not a valid split destination: leave it
      // untouched and let restoreSplitCarry return the carried half.
    }
    if (srcSlot === HOTBAR_START + selected || j === HOTBAR_START + selected) selectHotbar(selected);
    else renderSlots();
    return true;
  }
  const srcStack = inv[srcSlot];
  if (!srcStack || j === srcSlot) return false;
  // Clothing is an equipment item, not a held tool: keep it out of the six
  // hotbar slots so selecting a slot can never leave empty invisible hands.
  const srcDef = ITEMS[srcStack.id];
  if (j >= HOTBAR_START && srcDef && srcDef.wearSlot) return false;
  const dstStack = inv[j];
  if (dstStack && dstStack.id === srcStack.id) {
    // Same-item merge: top up the target and keep any leftover in the source
    // slot. A full target is a no-op (matching stacks never swap).
    const room = Math.max(0, stackMaxFor(srcStack.id) - dstStack.count);
    const move = Math.min(srcStack.count, room);
    if (move > 0) {
      dstStack.count += move;
      srcStack.count -= move;
      if (srcStack.count <= 0) inv[srcSlot] = null;
      if (srcSlot === HOTBAR_START + selected || j === HOTBAR_START + selected) selectHotbar(selected);
      else renderSlots();
    }
    return true;
  }
  const tmp = inv[j];
  inv[j] = inv[srcSlot];
  inv[srcSlot] = tmp;
  // The selected hotbar slot is the source of truth for the held item. A drag
  // can replace it with a different stack (upper→selected slot) or move the
  // held stack away (selected→upper/another hotbar). Re-select the same hotbar
  // index through the normal equip path so the viewmodel shows the slot's NEW
  // item, or nothing when it became empty. This is deliberately not done for
  // swaps that leave the selected slot alone.
  if (srcSlot === HOTBAR_START + selected || j === HOTBAR_START + selected) selectHotbar(selected);
  else renderSlots();
  return true;
}

// Clears every drag highlight/ghost. Called by mouseup with keepCarry=true
// (the drop logic below consumes/restores the carried half itself) and by
// every cancel path (panel close, death/reset, access loss) with no argument,
// where a middle-click split's carried half must be returned to its source so
// closing a container mid-drag can never lose it.
function endDragVisuals(keepCarry) {
  for (const el of slotEls) el.classList.remove('drag-src', 'drag-over');
  for (const el of document.querySelectorAll('.equip-slot')) el.classList.remove('drag-over', 'accepts', 'reject');
  for (const el of document.querySelectorAll('.furnace-slot')) el.classList.remove('drag-src', 'drag-over', 'accepts', 'reject');
  for (const el of document.querySelectorAll('.backpack-slot')) el.classList.remove('drag-src', 'drag-over');
  for (const el of document.querySelectorAll('.chest-slot')) el.classList.remove('drag-src', 'drag-over');
  ghostEl.style.display = 'none';
  dragOverEl = null;
  if (!keepCarry && drag && drag.split) restoreSplitCarry(drag);
}

document.addEventListener('mousemove', (e) => {
  if (!drag) return;
  ghostEl.style.left = e.clientX + 'px';
  ghostEl.style.top = e.clientY + 'px';
  const under = document.elementFromPoint(e.clientX, e.clientY);
  const fEl = under && under.closest ? under.closest('[data-furnace-slot]') : null;
  const bEl = under && under.closest ? under.closest('[data-backpack-slot]') : null;
  const cEl = under && under.closest ? under.closest('[data-chest-slot]') : null;
  const eEl = under && under.closest ? under.closest('[data-equip-slot]') : null;
  const el = fEl || bEl || cEl || (under && under.closest ? under.closest('[data-slot]') : null);
  if (el !== dragOverEl) {
    if (dragOverEl) dragOverEl.classList.remove('drag-over');
    dragOverEl = el;
    if (el) {
      el.classList.add('drag-over');
      // While carrying an inventory item over the furnace, hint which slots
      // accept it. Output slots are take-only and always reject deposits.
      if (fEl && !drag.furnace) {
        const src = drag.carried || inv[drag.slot];
        for (const fs of document.querySelectorAll('.furnace-slot')) {
          const ok = src && furnaceSlotAccepts(fs.dataset.furnaceSlot, src.id);
          fs.classList.toggle('accepts', !!ok); fs.classList.toggle('reject', !ok);
        }
      }
    }
  }
  if (drag && !drag.furnace && !drag.backpack && !drag.chest) {
    for (const q of document.querySelectorAll('.equip-slot')) {
      const src = drag.carried || inv[drag.slot];
      const wearable = !!(src && ITEMS[src.id] && ITEMS[src.id].wearSlot === q.dataset.equipSlot);
      q.classList.toggle('accepts', eEl === q && wearable);
      q.classList.toggle('reject', eEl === q && !wearable);
    }
  }
});

document.addEventListener('mouseup', (e) => {
  if (!drag) return;
  const src = drag;
  const under = document.elementFromPoint(e.clientX, e.clientY);
  const fEl = under && under.closest ? under.closest('[data-furnace-slot]') : null;
  const bEl = under && under.closest ? under.closest('[data-backpack-slot]') : null;
  const cEl = under && under.closest ? under.closest('[data-chest-slot]') : null;
  const eEl = under && under.closest ? under.closest('[data-equip-slot]') : null;
  const el = under && under.closest ? under.closest('[data-slot]') : null;
  endDragVisuals(true);
  drag = null;
  try {
    if (src.furnace) {
      // Dragging out of a furnace: fuel/ore stacks return to inventory, and
      // finished output stacks are collected the same way. A furnace slot can
      // never be dropped into another furnace slot (no input shuffling).
      if (el) withdrawFurnaceStack(src, Number(el.dataset.slot));
      return;
    }
    if (src.backpack) {
      if (el) withdrawBackpackToInventory(src.backpack, src.slot, Number(el.dataset.slot), src);
      return;
    }
    if (src.chest) {
      // Chest stacks return to the inventory (merge with the same item or move
      // into an empty slot) and can also be rearranged inside the same grid.
      if (el) withdrawChestStack(src, Number(el.dataset.slot));
      else if (cEl && chestOpen && chestOpenRec === src.chest) moveChestStack(src.chest, src.slot, Number(cEl.dataset.chestSlot), src.carried || null);
      return;
    }
    const srcSlot = src.slot;
    const carried = src.split ? src.carried : null;
    if (fEl) {
      depositInventorySlotToFurnace(srcSlot, fEl, carried);
      return;
    }
    if (bEl && backpackOpen && backpackOpenRec) {
      depositInventorySlotToBackpack(srcSlot, backpackOpenRec, Number(bEl.dataset.backpackSlot), carried);
      return;
    }
    if (cEl && chestOpen && chestOpenRec) {
      depositInventorySlotToChest(srcSlot, Number(cEl.dataset.chestSlot), carried);
      return;
    }
    if (eEl) {
      // A split half cannot be equipped; the finally block restores it.
      if (src.split) return;
      const srcItem = inv[srcSlot];
      if (srcItem && ITEMS[srcItem.id] && ITEMS[srcItem.id].wearSlot === eEl.dataset.equipSlot) {
        equipOperatorItemFromSlot(srcSlot);
      }
      return;
    }
    if (el) {
      dropInventoryOnInventorySlot(srcSlot, Number(el.dataset.slot), carried);
      return;
    }
    // Dropped outside every panel: a split half is cancelled (restored by the
    // finally block); a normal drag throws the whole stack into the world.
    if (!src.split && inv[srcSlot]) throwItem(srcSlot);
  } finally {
    if (src.split) restoreSplitCarry(src);
  }
});

// March the camera ray through the height field instead of raycasting the
// terrain mesh: sampleTerrain is a few array lookups, so ~1600 samples cost
// far less than three.js testing every triangle of the 320x320 grid.
function screenToGround(clientX, clientY, options = {}) {
  const ndc = new THREE.Vector2(
    (clientX / window.innerWidth) * 2 - 1,
    -(clientY / window.innerHeight) * 2 + 1
  );
  const raycaster = new THREE.Raycaster();
  // setFromCamera reads camera.matrixWorld as-is, but the renderer only
  // refreshes it at the end of the frame — without this, a camera moved
  // earlier in the same tick would cast against the previous frame's matrix.
  camera.updateMatrixWorld();
  raycaster.setFromCamera(ndc, camera);
  const o = raycaster.ray.origin, d = raycaster.ray.direction;
  const lim = WORLD_SIZE / 2 - 2;
  let a = 0, b = 0.5;
  for (let t = 0.5; t <= 800; t += 0.5) {
    const x = o.x + d.x * t, z = o.z + d.z * t;
    if (Math.abs(x) > lim || Math.abs(z) > lim) break;
    if (o.y + d.y * t <= groundAt(x, z)) {
      for (let k = 0; k < 12; k++) { // bisect the crossing
        const m = (a + b) / 2;
        if (o.y + d.y * m <= groundAt(o.x + d.x * m, o.z + d.z * m)) b = m;
        else a = m;
      }
      const tt = (a + b) / 2;
      return new THREE.Vector3(o.x + d.x * tt, o.y + d.y * tt, o.z + d.z * tt);
    }
    a = t; b = t + 0.5;
  }
  // Explicit commands need an actual look-ray hit; the build-aim fallback
  // below is only for its legacy convenience behavior.
  if (options.strict) return null;
  // Looking at the sky or past the world edge: drop a couple of meters ahead.
  const f = new THREE.Vector3();
  camera.getWorldDirection(f);
  const p = camera.position.clone().addScaledVector(f, 2.5);
  p.x = THREE.MathUtils.clamp(p.x, -lim, lim);
  p.z = THREE.MathUtils.clamp(p.z, -lim, lim);
  p.y = groundAt(p.x, p.z);
  return p;
}

// /walkto aims at the surface the crosshair is really on. groundAt() is a
// column height field that takes the HIGHEST slab at (x,z): aiming through a
// real doorway at a ground-floor point inside a roofed base reports the roof
// top and a phantom wall-cap point outside the footprint. Raycast the actual
// rendered building pieces first, taking the first upward-facing top face
// (floor/foundation slab, stair tread, landing); only then fall back to the
// strict ground height-field hit for open terrain.
function screenToWalkSurface(clientX, clientY) {
  const ndc = new THREE.Vector2((clientX / window.innerWidth) * 2 - 1, -(clientY / window.innerHeight) * 2 + 1);
  camera.updateMatrixWorld(true);
  const ray = new THREE.Raycaster();
  ray.setFromCamera(ndc, camera);
  if (typeof BUILD !== 'undefined' && BUILD.pieces && BUILD.pieces.length) {
    const groups = BUILD.pieces.map((p) => p.group).filter(Boolean);
    let hits = [];
    try { hits = ray.intersectObjects(groups, true); } catch (e) { hits = []; }
    for (const h of hits) {
      if (!h.object || !h.object.isMesh || !h.face) continue;
      let owner = h.object, piece = null;
      while (owner) { piece = BUILD.pieces.find((p) => p.group === owner) || null; if (piece) break; owner = owner.parent; }
      if (!piece) continue;
      const n = h.face.normal.clone().transformDirection(h.object.matrixWorld);
      if (n.y < 0.5) continue; // walls / sides / undersides are not walking surfaces
      return new THREE.Vector3(h.point.x, h.point.y, h.point.z);
    }
  }
  return screenToGround(clientX, clientY, { strict: true });
}

// ============================================================
