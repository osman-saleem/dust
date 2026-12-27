'use strict';
// Dust client stage: Player transform/velocity/vitals state, keyboard/mouse/pointer-lock input, ladder-zone physics and per-frame movement/collision.
// Loaded in manifest order by client/boot.js as a classic script so stages share
// the same global lexical environment. See client/README.md before editing.
// ---------------- Player ----------------
const pos = new THREE.Vector3();
const vel = new THREE.Vector3();
let yaw = 0, pitch = 0, headYaw = 0;
let onGround = false;
// Set by updatePlayer every frame; the viewmodel uses this for its locomotion
// sway so it always matches the movement rules actually in force (including
// later speed changes) instead of re-deriving sprint state from raw keys.
let playerSprinting = false;
// Crouch is a non-modal hold (C). Blend drives the lowered first-person eye
// line, the rig crouch blends and the third-person camera height.
let playerCrouching = false;
let playerCrouchBlend = 0;
const CROUCH_EYE_HEIGHT = 1.12;
const CROUCH_SPEED = 1.75;
const operatorEyeHeight = () => EYE_HEIGHT - (EYE_HEIGHT - CROUCH_EYE_HEIGHT) * playerCrouchBlend;
// Seconds of jump cooldown left after landing from a jump or a fall.
let landPause = 0;
// ---- Fall damage (owner rule; formula/constants shared in game-rules.js) ----
// A fall of up to 3 m (one 3 m wall height) is safe; 15 m (five wall heights)
// is lethal; between them damage interpolates linearly through the shared
// fallDamageForDrop() helper (6 m = 25, 9 m = 50, 12 m = 75, never over 100).
// "Drop" is the real vertical distance from the height at which the body last
// left the ground (jump takeoff or walking off a ledge) to the ground it lands
// on. A normal flat jump rises ~2.5 m and lands back at takeoff height, so its
// drop is 0; stepping/sliding down walkable slopes stays grounded. The landed
// drop is applied through damagePlayer(damage, 'fall'), so HUD, death message,
// corpse/backpack, respawn and player:state sync are the normal ones.
const FALL_DAMAGE = globalThis.DustRules.FALL_DAMAGE;
const fallDamageForDrop = globalThis.DustRules.fallDamageForDrop;
let fallTracking = null; // { fromY, peakY, startedAt } while airborne; null while grounded
let lastFall = null;     // most recent landing: { drop, fromY, peakY, toY, damage, applied, killed, at, ... }
const FALL_STATS = { landings: 0, damagingFalls: 0, totalDamage: 0 };
function beginFallTracking(startY) {
  if (fallTracking) return fallTracking;
  fallTracking = { fromY: startY, peakY: startY, startedAt: performance.now() };
  return fallTracking;
}
function resetFallTracking() { fallTracking = null; }
function fallSnapshot() {
  return {
    active: !!fallTracking,
    fromY: fallTracking ? fallTracking.fromY : null,
    peakY: fallTracking ? fallTracking.peakY : null,
    currentY: pos.y,
    last: lastFall ? { ...lastFall } : null,
    stats: { ...FALL_STATS },
    config: { ...FALL_DAMAGE, damageForDrop: fallDamageForDrop },
  };
}
// Called on the frame the feet reach the ground; `landingY` is the resolved
// feet height. Non-damaging landings are recorded too for diagnostics.
function resolveFall(landingY) {
  if (!fallTracking) return null;
  const t = fallTracking;
  resetFallTracking();
  const drop = Math.max(0, t.fromY - landingY);
  const damage = fallDamageForDrop(drop);
  const rec = { drop, fromY: t.fromY, peakY: Math.max(t.peakY, landingY), toY: landingY, damage, applied: 0, killed: false, healthBefore: health, healthAfter: health, at: performance.now() };
  FALL_STATS.landings++;
  if (damage > 0 && !playerDead) {
    const res = damagePlayer(damage, 'fall');
    rec.applied = res && res.applied ? res.applied : 0;
    rec.killed = !!(res && res.dead);
    rec.healthAfter = health;
    if (rec.applied > 0) { FALL_STATS.damagingFalls++; FALL_STATS.totalDamage += rec.applied; }
  }
  lastFall = rec;
  return rec;
}
// Deterministic diagnostics hook: lift the live player `height` metres above
// the real ground at (x,z) (default: current position), clear velocity and run
// the ordinary updatePlayer() physics in fixed steps until landing. It goes
// through the exact tracking/landing/damagePlayer path a real fall uses.
function simulateFallDrop(height, options = {}) {
  if (playerDead) return { ok: false, reason: 'dead' };
  const h = Number(height);
  if (!Number.isFinite(h) || h < 0) return { ok: false, reason: 'invalid_height' };
  const px = Number.isFinite(Number(options.x)) ? Number(options.x) : pos.x;
  const pz = Number.isFinite(Number(options.z)) ? Number(options.z) : pos.z;
  const step = Number(options.step) > 0 ? Number(options.step) : 1 / 60;
  const maxSteps = Math.max(1, Math.min(20000, Math.floor(Number(options.maxSteps) || 2400)));
  // Highest standable surface at (px,pz) below the requested release height.
  const ground = playerGroundAt(px, pz, sampleTerrain(px, pz) + h + 20);
  pos.set(px, ground + h, pz);
  vel.set(0, 0, 0);
  onGround = false; landPause = 0;
  resetFallTracking();
  beginFallTracking(pos.y);
  let steps = 0;
  while (!onGround && !playerDead && steps < maxSteps) { updatePlayer(step); steps++; }
  return { ok: true, landed: onGround, steps, height: h, ground, fall: lastFall ? { ...lastFall } : null,
    health, alive: !playerDead, dead: playerDead, deathCause: deathCause || null, fallState: fallSnapshot() };
}
// ---- Player vitals ----
// Health is live gameplay state: damagePlayer() lowers it, the HUD reflects the
// change immediately, and reaching zero enters the death/respawn flow. Hunger
// and water are live 0..100 mechanics owned by 17g-survival.js: they drain on
// game time, berries restore both, and zero hunger or water drains 1 health per
// second in total until death (owner rule, shared zeroNeedDrain helper).
const MAX_HEALTH = 100;
const MAX_HUNGER = 100;
const MAX_WATER = 100;
let health = MAX_HEALTH;
let hunger = MAX_HUNGER;
let waterLevel = MAX_WATER;
let playerDead = false;
let lastDamage = null;
let deathCause = '';
// While Alt is held, the head (camera) looks around independently of the
// body's facing direction, up to ±150° in yaw.
let altHeld = false;
const HEAD_TURN_LIMIT = (Math.PI * 150) / 180;
// Releasing Alt eases the head back to the direction the body faced before the
// key went down (the body yaw never changes while Alt is held, so that is the
// target) over ALT_SNAP_TIME seconds — a quick return, not an instant snap.
const ALT_SNAP_TIME = 0.2;
let altSnapT = 0;      // seconds left on the return tween (0 = idle)
let altSnapFrom = 0;   // headYaw when the release started
let altSnapTo = 0;     // direction the head returns to
const wrapPi = (a) => THREE.MathUtils.euclideanModulo(a + Math.PI, 2 * Math.PI) - Math.PI;
const keys = Object.create(null);

// Building system state lives in one object so the hotbar hooks (which run at
// module load, before the building section below is initialised) can touch it
// without hitting a temporal dead zone. All build logic reads/writes BUILD.
const BUILD = {
  mode: null,            // null | 'build' | 'radial'
  piece: null,           // id of the selected piece
  pieces: [],            // placed pieces, newest last
  level: null,           // shared foundation top Y for the current build
  nextId: 1,             // piece id generator; walls/floors/stairs cite fid
  ghost: null,           // current ghost Group (rebuilt when its signature changes)
  ghostKey: '',          // signature of the descriptor the ghost was built for
  candidates: [],        // valid placements near the aim, best first
  candIndex: 0,
  radialOpen: false,
  radialHi: -1,
  stairRot: 0,              // quarter turns cycled with R on L/U stairs
  aim: new THREE.Vector3(),
};

{
  const [sx, , sz] = SPAWN;
  pos.set(sx, sampleTerrain(sx, sz), sz);
  yaw = Math.atan2(sx - cabin.x, sz - cabin.z); // start facing the open spawn meadow (former cabin site)
  headYaw = yaw;
}

const isAlt = (code) => code === 'AltLeft' || code === 'AltRight';
document.addEventListener('keydown', (e) => {
  // Inventory, crafting and the furnace sidebar are non-modal workbenches:
  // WASD/Shift/Space keep updating gameplay keys while they are open. Only
  // text/dialogs/death/radials own and suppress movement input. The chest
  // storage sidebar is likewise non-modal.
  if (playerDead || optionsOpen || furnaceRadialOpen || backpackOpen || chatOpen || codePadOpen || codeLockRadialOpen || deployOverlayOpen()) return;
  keys[e.code] = true;
  if (e.code === 'Space') e.preventDefault();
  if (isAlt(e.code)) { e.preventDefault(); if (!altHeld) { altHeld = true; altSnapT = 0; } }
});
document.addEventListener('keyup', (e) => {
  keys[e.code] = false;
  if (isAlt(e.code) && !keys['AltLeft'] && !keys['AltRight']) {
    altHeld = false;
    // Ease the head back to where it faced before Alt, over ALT_SNAP_TIME.
    altSnapFrom = headYaw;
    altSnapTo = yaw;
    altSnapT = ALT_SNAP_TIME;
  }
});
window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; altHeld = false; altSnapT = 0; setSoftLock(false); });

const overlay = document.getElementById('overlay');
const crosshair = document.getElementById('crosshair');
const optionsEl = document.getElementById('options');
const fovSliderEl = document.getElementById('fov-slider');
const fovValueEl = document.getElementById('fov-value');
const mouseSensitivitySliderEl = document.getElementById('mouse-sensitivity-slider');
const mouseSensitivityValueEl = document.getElementById('mouse-sensitivity-value');
// Mouse-look sensitivity is a multiplier on the original 0.0022 rad/px.
// 1.0 keeps the tuned default; the options slider changes it live (also while
// holding Alt for independent head look). The limits are mirrored in the HTML.
const MOUSE_LOOK_BASE = 0.0022;
const MOUSE_SENSITIVITY = { min: 0.2, max: 3, step: 0.05, default: 1 };
let mouseSensitivity = MOUSE_SENSITIVITY.default;
let locked = false;
// True between closing a gameplay dialog (usually with Escape) and actually
// reacquiring pointer lock. Chrome/Edge may refuse requestPointerLock() from an
// Escape keydown, so this grace mode keeps the cursor hidden and mouse-look
// alive; the next permitted gesture upgrades it to real pointer lock.
let softLocked = false;
let optionsOpen = false;
let started = false; // the start title/prompt is a one-time gate, never a pause/controls screen

function setSoftLock(on) {
  on = !!on;
  if (softLocked === on) return;
  softLocked = on;
  document.body.classList.toggle('soft-locked', on);
}

function hasPointerControl() { return locked || softLocked; }

// New hold-E deployable overlays (sleeping bag radial/dialogs, Tool Cupboard
// radial) expose one blocking predicate from stage 13; forward-declared here
// because these listeners only run after every stage has loaded.
function deployOverlayOpen() { return typeof deployUiBlocking === 'function' && !!deployUiBlocking(); }

overlay.addEventListener('click', () => renderer.domElement.requestPointerLock());
document.addEventListener('pointerlockchange', () => {
  const wasLocked = locked;
  locked = document.pointerLockElement === renderer.domElement;
  if (locked) { started = true; setSoftLock(false); }
  syncOverlay();
  updateChatVisibility();
  // Browsers consume the physical Escape that leaves pointer lock themselves;
  // the page never gets that first keydown. Treat an unexpected loss of lock
  // during gameplay as that Escape press and open the options menu right away,
  // instead of stranding the player with a free cursor until a second Escape.
  // Programmatic releases for the inventory/furnace/build radial already have
  // their own dialog flag set before exitPointerLock(), so they are ignored
  // here. A blur (Alt-Tab) also releases the lock but is not an Escape press.
  if (!playerDead && !locked && wasLocked && started && document.hasFocus() &&
      !optionsOpen && !invOpen && !craftOpen && !furnaceOpen && !furnaceRadialOpen && !backpackOpen && !chestOpen && !BUILD.radialOpen && !window.__dustUpgradeOpen && !chatOpen && !codePadOpen && !codeLockRadialOpen && !deployOverlayOpen()) {
    if (BUILD.mode === 'build') exitBuildMode(); // a browser-consumed Esc leaves build mode too
    openOptions();
  }
});
// Pointer position in client coordinates. During the building radial this is
// a virtual cursor driven by pointer-lock relative motion (see below).
const mouse = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
document.addEventListener('mousemove', (e) => {
  if (BUILD.radialOpen || window.__dustUpgradeOpen) {
    // Keep native pointer lock held for the whole radial interaction. That
    // gives unlimited relative mouselook immediately on release (the physical
    // cursor never hits a screen edge) and avoids Edge's broken cursor-restore
    // after exiting/re-entering pointer lock. Move the drawn pointer by the
    // same relative deltas that camera look uses, starting from the hub every
    // time.
    const dx = Number(e.movementX) || 0, dy = Number(e.movementY) || 0;
    mouse.x = THREE.MathUtils.clamp(mouse.x + dx, 0, Math.max(0, window.innerWidth - 1));
    mouse.y = THREE.MathUtils.clamp(mouse.y + dy, 0, Math.max(0, window.innerHeight - 1));
    positionRadialCursor();
    return;
  }
  mouse.x = e.clientX;
  mouse.y = e.clientY;
  // While the soft lock is active the pointer is hidden even though the
  // browser has not granted real pointer lock yet. mousemove movementX/Y is
  // still reported, so camera look works immediately after Escape closes the
  // menu instead of needing a click to re-lock first.
  if (!locked && !softLocked) return;
  const mouseLookScale = MOUSE_LOOK_BASE * mouseSensitivity;
  if (altHeld) {
    // Head turns freely while the body keeps its facing direction.
    // Clamp the offset after adding this event's delta, without reducing the
    // result modulo 2π first: a fast flick past the boundary must saturate
    // there, not wrap a full turn back to the inside of the allowed arc.
    const turn = -e.movementX * mouseLookScale;
    const off = wrapPi(headYaw - yaw);
    headYaw = yaw + THREE.MathUtils.clamp(off + turn, -HEAD_TURN_LIMIT, HEAD_TURN_LIMIT);
  } else {
    yaw -= e.movementX * mouseLookScale;
    headYaw = yaw;
    altSnapT = 0; // mouse look cancels any in-flight snap-back tween
  }
  pitch -= e.movementY * mouseLookScale;
  pitch = THREE.MathUtils.clamp(pitch, -1.45, 1.45);
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// True while the feet rest on a ladder tread: the L/U ladders are steeper
// than the walkable-slope limit, so climbing them is allowed by design.
// ---- Deployed ladder movement zone ------------------------------------
// Separate from onLadder() below, which only identifies stair-tread floors.
// A deployed ladder creates a thin invisible box along its length, in front of
// the wall: local u across its width, depth outward from its surface, along
// vertical distance from its bottom. Only the player's foot point decides
// membership, so looking freely never changes whether they are held.
let ladderJumpLatch = false;
// True only while a fresh jump impulse is still visibly above ordinary slow
// ladder climbing. It is diagnostic: unlike the old launch flag it NEVER
// disables the viscous drag. A ladder jump is a quick, brief velocity jolt;
// molasses damping immediately eats it unless the same displacement carries
// the feet out of the zone. Once outside, normal gravity/movement keeps the
// exact exit velocity (there is no speed boost or damping snap).
let ladderLaunch = false;
let ladderJumpTicks = 0;

function ladderZoneAt(x, y, z) {
  let best = null;
  for (const rec of DEPLOY.placed) {
    if (rec.type !== 'ladder') continue;
    const dx = x - rec.x, dz = z - rec.z;
    const u = dx * rec.tangent.x + dz * rec.tangent.z;
    const depth = dx * rec.normal.x + dz * rec.normal.z;
    const along = y - rec.base;
    if (Math.abs(u) <= LADDER_ZONE_HALF_WIDTH && depth >= 0 && depth <= LADDER_ZONE_DEPTH &&
        along >= -LADDER_ZONE_BELOW && along <= LADDER_H) {
      // At a vertical stack's seam both zones can overlap slightly. Always
      // choose the highest ladder whose zone contains the feet: the upper
      // ladder begins below its own base (zoneBelow), so there is no gap and
      // previously-placed lower ladders can never pin the climber to the
      // upper ladder's underside.
      if (!best || rec.base > best.rec.base) best = { rec, u, depth, along };
    }
  }
  return best;
}

// WASD inside the ladder zone moves along the actual 3D look direction
// (including pitch) for W/S, with A/D along camera-right. The result is
// normalized so diagonals and looking straight up share one slow speed.
function ladderMoveDirection(fwd, strafe) {
  if (fwd === 0 && strafe === 0) return null;
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const sy = Math.sin(headYaw), cy = Math.cos(headYaw);
  const fx = -sy * cp, fy = sp, fz = -cy * cp; // camera forward in world space
  let dx = fx * fwd + cy * strafe;
  let dy = fy * fwd;
  let dz = fz * fwd - sy * strafe;
  const len = Math.hypot(dx, dy, dz);
  if (len < 1e-9) return null;
  return { x: dx / len, y: dy / len, z: dz / len };
}

function onLadder() {
  for (const f of floorRegions) {
    if (!f.ladder) continue;
    if (Math.abs(pos.y - f.top) <= STEP_OVER + 1e-3 && floorRegionContains(f, pos.x, pos.z)) return true;
  }
  return false;
}

function updatePlayer(dt) {
  // A dead player stays where they fell: no input, gravity or ladder motion
  // until respawnPlayer() restores them at the island spawn point.
  if (playerDead) {
    resetFallTracking(); // a corpse never "lands" and takes fall damage
    vel.set(0, 0, 0);
    playerSprinting = false;
    playerCrouching = false;
    playerCrouchBlend = Math.max(0, playerCrouchBlend - dt * 4);
    if (onGround) landPause = 0;
    camera.position.set(pos.x, pos.y + operatorEyeHeight(), pos.z);
    camera.rotation.set(pitch, headYaw, 0);
    return;
  }
  if (landPause > 0) landPause = Math.max(0, landPause - dt);
  let fwd = 0, strafe = 0;
  // Inventory, crafting, furnace and chest sidebars keep WASD live.
  if (!furnaceRadialOpen && !backpackOpen && !chatOpen && !codePadOpen && !codeLockRadialOpen) {
    if (keys['KeyW']) fwd += 1;
    if (keys['KeyS']) fwd -= 1;
    if (keys['KeyD']) strafe += 1;
    if (keys['KeyA']) strafe -= 1;
  }

  // /noclip: collision-free inspection flight, no gravity/ladder/terrain snap.
  // Flying is not falling: forget any drop in progress; when noclip is turned
  // off mid-air, the generic airborne start below measures the fall from there.
  if (noclipEnabled) { resetFallTracking(); updateNoclipMovement(dt, fwd, strafe); return; }

  // ---- Deployed-ladder zone: zero gravity, heavy drag, slow 3D WASD ------
  // Gravity is skipped and sprint ignored. WASD drives a slow target velocity
  // along the full 3D look direction through exponential molasses drag.
  // A fresh Space press gives a quick, brief velocity jolt: pure +Y with no
  // movement held, otherwise along the look-relative held direction (W+jump
  // looking level is pure forward). On following frames the SAME molasses
  // drag applies to that velocity. Only if the jolt carries the feet outside
  // the invisible box does normal gravity take over, starting with exactly
  // the velocity at the boundary. There is no sustained high-speed mode.
  const ladderRig = ladderZoneAt(pos.x, pos.y, pos.z);
  const wantCrouch = !!keys['KeyC'] && !ladderRig;
  playerCrouching = wantCrouch;
  playerCrouchBlend += ((wantCrouch ? 1 : 0) - playerCrouchBlend) * (1 - Math.exp(-dt * 14));
  if (ladderRig) {
    resetFallTracking(); // ladder climbing/launching is not a free fall
    playerSprinting = false;
    const dir = ladderMoveDirection(fwd, strafe);
    const tx = dir ? dir.x * LADDER_MOVE_SPEED : 0;
    const ty = dir ? dir.y * LADDER_MOVE_SPEED : 0;
    const tz = dir ? dir.z * LADDER_MOVE_SPEED : 0;
    const kv = 1 - Math.exp(-LADDER_VISCOSITY * dt);
    if (keys['Space'] && !ladderJumpLatch) {
      // W+jump while looking level gives dir.y = 0, so the result is purely
      // horizontal forward. Looking up tilts that same launch upward; no
      // movement keys gives a straight-up launch regardless of view pitch.
      if (dir) vel.set(dir.x * LADDER_JUMP_SPEED, dir.y * LADDER_JUMP_SPEED, dir.z * LADDER_JUMP_SPEED);
      else vel.set(0, LADDER_JUMP_SPEED, 0);
      ladderLaunch = true;
      ladderJumpTicks = 0;
    } else {
      // Ordinary slow climbing and the decaying tail of every jump use the
      // same heavy ladder drag. A jump is never exempt from the molasses.
      vel.x += (tx - vel.x) * kv;
      vel.y += (ty - vel.y) * kv;
      vel.z += (tz - vel.z) * kv;
      if (ladderLaunch) {
        ladderJumpTicks++;
        // Once the decaying jolt is back down to ordinary slow-climb speed,
        // stop calling it a launch. Drag continues regardless of this flag.
        if (vel.length() <= LADDER_MOVE_SPEED * LADDER_JUMP_TAIL + 0.02) ladderLaunch = false;
      }
    }
    ladderJumpLatch = !!keys['Space'];
    onGround = false; // zero gravity: ground contact is just a solid boundary below
    const lim = WORLD_SIZE / 2 - 2;
    pos.x += vel.x * dt;
    pos.z += vel.z * dt;
    pos.x = THREE.MathUtils.clamp(pos.x, -lim, lim);
    pos.z = THREE.MathUtils.clamp(pos.z, -lim, lim);
    resolveCollisions();
    const oldFeetY = pos.y;
    pos.y += vel.y * dt;
    if (vel.y > 0) {
      let ceilY = Infinity;
      for (const c of nearbyColliders(pos.x, pos.z)) {
        if ((c.t !== 4 && c.t !== 5) || c.y0 === undefined) continue;
        if (oldFeetY + PLAYER_HEIGHT <= c.y0 + 1e-6 &&
            pos.y + PLAYER_HEIGHT > c.y0 &&
            footprintOverlap(c, pos.x, pos.z, PLAYER_RADIUS)) {
          if (c.y0 < ceilY) ceilY = c.y0;
        }
      }
      if (ceilY < Infinity) { pos.y = ceilY - PLAYER_HEIGHT; vel.y = 0; }
    }
    const ladderGround = playerGroundAt(pos.x, pos.z, pos.y);
    if (pos.y <= ladderGround) { pos.y = ladderGround; if (vel.y < 0) vel.y = 0; }
    if (altSnapT > 0 && !altHeld) {
      altSnapT = Math.max(0, altSnapT - dt);
      const p = 1 - altSnapT / ALT_SNAP_TIME;
      const e2 = p * p * (3 - 2 * p);
      headYaw = altSnapFrom + wrapPi(altSnapTo - altSnapFrom) * e2;
    }
    camera.position.set(pos.x, pos.y + operatorEyeHeight(), pos.z);
    camera.rotation.set(pitch, headYaw, 0);
    return;
  }
  ladderLaunch = false; ladderJumpTicks = 0; // outside the zone, ordinary gravity/movement owns the exact exit velocity
  ladderJumpLatch = !!keys['Space']; // entering with Space already held must not auto-push
  // Fall tracking follows the real airborne state. Grounded frames never track;
  // the first airborne frame without a recorded takeoff (leaving a ladder,
  // noclip off, initial spawn, restored mid-air position) starts the drop from
  // the current feet height. A jump or a walked-off ledge records its takeoff
  // height explicitly at the transition below.
  if (onGround) resetFallTracking();
  else if (!fallTracking) beginFallTracking(pos.y);

  // Sprinting only applies while moving straight forward; any strafe or
  // backward input drops to walk speed.
  const sprinting = (keys['ShiftLeft'] || keys['ShiftRight']) && fwd === 1 && strafe === 0 && !wantCrouch;
  playerSprinting = !!sprinting;
  const speed = wantCrouch ? CROUCH_SPEED : (sprinting ? RUN_SPEED : WALK_SPEED);
  const sin = Math.sin(yaw), cos = Math.cos(yaw);
  // forward = (-sin, 0, -cos), right = (cos, 0, -sin)
  const k = Math.min(1, dt * 10);
  if (onGround) {
    // Ground movement is unchanged: accelerate toward the input speed and
    // settle there quickly (with the existing sprint/diagonal rules).
    const tx = (-sin * fwd + cos * strafe) * speed;
    const tz = (-cos * fwd - sin * strafe) * speed;
    vel.x += (tx - vel.x) * k;
    vel.z += (tz - vel.z) * k;
  } else if (fwd !== 0 || strafe !== 0) {
    // Air movement adds a small steering acceleration on top of the momentum
    // carried out of the jump; it never drags that momentum toward a low
    // airborne target speed. The steering contribution is capped at the old
    // AIR_MOVE target along the pressed direction (0.728 m/s from a walk-speed
    // input), so holding W through a sprint jump neither brakes nor speeds up.
    const len = Math.hypot(fwd, strafe);
    const dx = (-sin * fwd + cos * strafe) / len;
    const dz = (-cos * fwd - sin * strafe) / len;
    const along = vel.x * dx + vel.z * dz;
    const wantAlong = speed * AIR_MOVE;
    if (along < wantAlong) {
      const add = Math.min(wantAlong - along, AIR_CONTROL * dt);
      vel.x += dx * add;
      vel.z += dz * add;
    }
  }

  // Slope rules, grounded only. Within MAX_CLIMB every direction is free and
  // the ground snap below carries the player up and down the surface. Beyond
  // it the slope acts like a wall: only the component of motion that would
  // climb it is removed, so contour travel and downhill travel stay available.
  // Airborne movement is never restricted — a jump plus forward input is how
  // you clear anything steeper than the walkable limit.
  if (onGround) {
    // The climb limit is a terrain rule, and floor building pieces are flat
    // by construction. Sampling +-2 m around the feet would straddle a slab
    // edge onto terrain metres below — a fabricated cliff whose "uphill"
    // component cancels legitimate walking whenever the surface underfoot
    // is a piece (foundations rise only FOUND_RISE, floors sit WALL_H up).
    const groundHere = playerGroundAt(pos.x, pos.z, pos.y);
    const organic = organicSurfaceAt(pos.x, pos.z, pos.y);
    const onOrganic = organic !== null && Math.abs(groundHere - organic.y) < 1e-5;
    const onPiece = !onOrganic && groundHere > sampleTerrain(pos.x, pos.z) + 1e-3;
    if (!onPiece) {
      let gx, gz;
      if (onOrganic) {
        // Exact gradient of the rendered rock/trunk facet under the feet:
        // same walkable-slope rule as the terrain height field.
        gx = organic.gx; gz = organic.gz;
      } else {
        const e = 2;
        gx = (playerGroundAt(pos.x + e, pos.z, pos.y) - playerGroundAt(pos.x - e, pos.z, pos.y)) / (2 * e);
        gz = (playerGroundAt(pos.x, pos.z + e, pos.y) - playerGroundAt(pos.x, pos.z - e, pos.y)) / (2 * e);
      }
      const g2 = gx * gx + gz * gz;
      // The reference ladders are steeper than the 45-degree walkable-slope
      // limit, so while the feet rest on a ladder tread (the treads tile the
      // flight continuously) the climb restriction is lifted.
      if (g2 > MAX_CLIMB * MAX_CLIMB && !onLadder()) {
        const climb = vel.x * gx + vel.z * gz; // > 0: motion heads uphill
        if (climb > 0) {
          vel.x -= climb * gx / g2;
          vel.z -= climb * gz / g2;
        }
      }
    }
  }

  const px0 = pos.x, pz0 = pos.z;
  pos.x += vel.x * dt;
  pos.z += vel.z * dt;
  const lim = WORLD_SIZE / 2 - 2;
  pos.x = THREE.MathUtils.clamp(pos.x, -lim, lim);
  pos.z = THREE.MathUtils.clamp(pos.z, -lim, lim);

  resolveCollisions();

  if (keys['Space'] && onGround && landPause <= 0) {
    beginFallTracking(pos.y); // takeoff height: a flat jump lands back here (drop 0)
    vel.y = JUMP_VELOCITY;
    onGround = false;
  }

  if (!onGround) vel.y -= GRAVITY * dt;
  const oldFeetY = pos.y;
  pos.y += vel.y * dt;
  if (fallTracking && pos.y > fallTracking.peakY) fallTracking.peakY = pos.y;

  // Vertical ceiling collision: a rising head stops at the underside of any
  // floor slab, stair tread or landing overhead instead of passing through it.
  // (Horizontal overlap is handled separately below; at the clamped height the
  // head merely touches c.y0, which resolveCollisions treats as clear.)
  if (vel.y > 0) {
    let ceilY = Infinity;
    for (const c of nearbyColliders(pos.x, pos.z)) {
      if ((c.t !== 4 && c.t !== 5) || c.y0 === undefined) continue;
      if (oldFeetY + PLAYER_HEIGHT <= c.y0 + 1e-6 &&
          pos.y + PLAYER_HEIGHT > c.y0 &&
          footprintOverlap(c, pos.x, pos.z, PLAYER_RADIUS)) {
        if (c.y0 < ceilY) ceilY = c.y0;
      }
    }
    if (ceilY < Infinity) {
      pos.y = ceilY - PLAYER_HEIGHT;
      vel.y = 0;
    }
  }

  const ground = playerGroundAt(pos.x, pos.z, pos.y);
  if (onGround) {
    // Stick to the ground the way floor snapping does in Godot and Unity:
    // while the surface stays within one step of the feet, follow it — down
    // over dips and down slopes without hopping, up over bumps and small
    // steps. Ground falling away by more than one step means an edge was
    // walked off, which becomes a fall.
    if (ground - pos.y > SNAP_DIST) {
      // A step too tall to walk up: back out of it so the face is never
      // clipped into, and cancel the climb component so the player slides
      // along it instead of grinding forward.
      pos.x = px0;
      pos.z = pz0;
      const e = 2;
      const gx = (playerGroundAt(pos.x + e, pos.z, pos.y) - playerGroundAt(pos.x - e, pos.z, pos.y)) / (2 * e);
      const gz = (playerGroundAt(pos.x, pos.z + e, pos.y) - playerGroundAt(pos.x, pos.z - e, pos.y)) / (2 * e);
      const g2 = gx * gx + gz * gz;
      if (g2 > 1e-6) {
        const climb = vel.x * gx + vel.z * gz;
        if (climb > 0) {
          vel.x -= climb * gx / g2;
          vel.z -= climb * gz / g2;
        }
      }
    } else if (pos.y - ground > SNAP_DIST) {
      beginFallTracking(pos.y); // takeoff height = the ledge we just walked off
      onGround = false; // walked off a ledge
    } else {
      pos.y = ground;
      vel.y = 0;
    }
  } else if (pos.y <= ground) {
    pos.y = ground;
    vel.y = 0;
    onGround = true;
    landPause = 0.4; // no second jump for 0.4 s after landing
    // Real landed drop -> shared linear formula -> normal damage/death path.
    resolveFall(pos.y);
  }

  // Snap-back: while the release tween is running, ease the head from where
  // the key was let go back to the pre-Alt direction with a smoothstep, so
  // the return is fast (~0.2 s) but not an instant jump.
  if (altSnapT > 0 && !altHeld) {
    altSnapT = Math.max(0, altSnapT - dt);
    const p = 1 - altSnapT / ALT_SNAP_TIME;
    const e2 = p * p * (3 - 2 * p);
    headYaw = altSnapFrom + wrapPi(altSnapTo - altSnapFrom) * e2;
  }

  camera.position.set(pos.x, pos.y + operatorEyeHeight(), pos.z);
  camera.rotation.set(pitch, headYaw, 0);
}
