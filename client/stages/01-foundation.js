'use strict';
// Dust client stage: Runtime flags, game/config constants, seeded noise and island height field.
// Loaded in manifest order by client/boot.js as a classic script so stages share
// the same global lexical environment. See client/README.md before editing.

// Multiplayer state is initialized after the world/UI have been built (near
// the bottom of this file). Hooks in the world-mutation functions use these
// guards so a remote snapshot/applied event can never echo back to the server.
let MP = null;
let applyingRemote = 0;
function withRemoteApply(fn) {
  applyingRemote++;
  try { return fn(); } finally { applyingRemote--; }
}

// ---------------- Config ----------------
const WORLD_SIZE = 8400;       // meters, square terrain (10x scale)
const SEGMENTS = 320;          // terrain grid resolution (same face density as before)
const ISLAND_RADIUS = 3400;    // dome radius of the island
const EYE_HEIGHT = 1.7;
const WALK_SPEED = 4.55 * 0.8; // 80% of the previous 4.55 m/s walking speed = 3.64 m/s
const RUN_SPEED = WALK_SPEED * 1.6; // sprinting is 60% faster than walking = 5.824 m/s
const JUMP_VELOCITY = 11.2; // tuned for task 11: clear a 3 m wall from a ~1.5 m stair ledge with margin
const GRAVITY = globalThis.DustRules.GRAVITY; // shared with the server-side bot bodies
const PLAYER_RADIUS = 0.6;   // horizontal pushout radius for the walking body
const PLAYER_HEIGHT = 1.8;   // body height; boulders only collide in this band
const JUMP_HEIGHT = (JUMP_VELOCITY * JUMP_VELOCITY) / (2 * GRAVITY); // ~2.51 m
const AIR_MOVE = 0.2; // mid-air WASD steering only adds up to a fifth of grounded move speed
const AIR_CONTROL = WALK_SPEED * AIR_MOVE * 10; // m/s² of gentle mid-air steering acceleration
const STEP_OVER = 0.55;      // deadwood whose top stays under this is stepped over
const MAX_CLIMB = 1.0;       // |grad h| within which slopes are walkable floor
                             // (45 degrees, the standard walkable-floor angle;
                             // cf. Godot's floor_max_angle). Steeper faces act
                             // like walls: only the climbing component is
                             // blocked, contour and downhill travel stay free.
const SNAP_DIST = 0.6;       // how far the feet may leave the surface while
                             // grounded — the step-up/step-down limit (cf.
                             // Godot's floor_snap_length, Unity's Step Offset)

// ---------------- Seeded Perlin noise / island height field ----------------
// The deterministic noise and height field live in shared/terrain-height.js:
// the browser mesh and authoritative Node navigation sample the same values.
const { mulberry32, makePerlin, noiseA, noiseB, noiseW, noiseS, noiseP, noiseM, noiseT, noiseU, noiseR, noiseL,
  noiseBirch, noiseMaple, fbm, ridged, smoothstep, mix, SCALE, heightAt } = globalThis.DustTerrain;
