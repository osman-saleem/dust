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
const GRAVITY = 25;
const PLAYER_RADIUS = 0.6;   // horizontal pushout radius for the walking body
const PLAYER_HEIGHT = 1.8;   // body height; boulders only collide in this band
const JUMP_HEIGHT = (JUMP_VELOCITY * JUMP_VELOCITY) / (2 * GRAVITY); // ~2.51 m
const AIR_MOVE = 0.2; // mid-air WASD steering only adds up to a fifth of grounded move speed
const AIR_CONTROL = WALK_SPEED * AIR_MOVE * 10; // m/sÂ² of gentle mid-air steering acceleration
const STEP_OVER = 0.55;      // deadwood whose top stays under this is stepped over
const MAX_CLIMB = 1.0;       // |grad h| within which slopes are walkable floor
                             // (45 degrees, the standard walkable-floor angle;
                             // cf. Godot's floor_max_angle). Steeper faces act
                             // like walls: only the climbing component is
                             // blocked, contour and downhill travel stay free.
const SNAP_DIST = 0.6;       // how far the feet may leave the surface while
                             // grounded â€” the step-up/step-down limit (cf.
                             // Godot's floor_snap_length, Unity's Step Offset)

// ---------------- Seeded Perlin noise ----------------
function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makePerlin(seed) {
  const rand = mulberry32(seed);
  const base = new Uint8Array(256);
  for (let i = 0; i < 256; i++) base[i] = i;
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [base[i], base[j]] = [base[j], base[i]];
  }
  const p = new Uint8Array(512);
  for (let i = 0; i < 512; i++) p[i] = base[i & 255];

  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  const lerp = (a, b, t) => a + (b - a) * t;
  const grad = (hash, x, y) => {
    const h = hash & 7;
    const u = h < 4 ? x : y;
    const v = h < 4 ? y : x;
    return ((h & 1) === 0 ? u : -u) + ((h & 2) === 0 ? v : -v);
  };

  return function (x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const X = ix & 255, Y = iy & 255;
    const fx = x - ix, fy = y - iy; // fractional part, always in [0,1) even for negatives
    const u = fade(fx), v = fade(fy);
    const A = p[X] + Y, B = p[X + 1] + Y;
    // Top corners live on lattice row Y+1, so they must index p[A+1]/p[B+1];
    // reusing p[A]/p[B] would make the noise jump at every integer lattice line.
    return lerp(
      lerp(grad(p[A], fx, fy), grad(p[B], fx - 1, fy), u),
      lerp(grad(p[A + 1], fx, fy - 1), grad(p[B + 1], fx - 1, fy - 1), u),
      v
    );
  };
}

const noiseA = makePerlin(1337);
const noiseB = makePerlin(2024);
const noiseW = makePerlin(777); // domain warp
const noiseS = makePerlin(888); // coastline shape
const noiseP = makePerlin(555); // flatland and bench masks
const noiseM = makePerlin(999); // mountain-zone mask
const noiseT = makePerlin(4242); // forest patch mask
const noiseU = makePerlin(7777); // forest sub-cluster mask
const noiseR = makePerlin(3131); // boulder zone mask
const noiseL = makePerlin(6161); // fallen-wood patch mask
const noiseBirch = makePerlin(5151); // birch-grove mask
const noiseMaple = makePerlin(7373); // maple-grove mask

function fbm(noise, x, y, octaves) {
  let value = 0, amp = 1, freq = 1, total = 0;
  for (let i = 0; i < octaves; i++) {
    value += amp * noise(x * freq, y * freq);
    total += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return value / total;
}

// Ridged multifractal: |noise| folded into sharp crests, so the terrain gets
// pointed mountain ridges instead of rounded dunes. Output in roughly [-1, 1].
function ridged(noise, x, y, octaves) {
  let value = 0, amp = 1, freq = 1, total = 0;
  for (let i = 0; i < octaves; i++) {
    const n = Math.abs(noise(x * freq, y * freq));
    value += amp * (1 - 2 * n);
    total += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return value / total;
}

const smoothstep = (a, b, x) => {
  const t = Math.min(Math.max((x - a) / (b - a), 0), 1);
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;

// ---------------- Island height field ----------------
// Organic island: a lobed coast from a noise-corrected shore distance, wide
// flat coastal lowlands, several mountain ranges clustered inland (ridged
// crests â€” no single central cone), and flat benches carved onto the slopes
// and summits by snapping terrain to contour steps inside slow mask blobs.
// Every noise runs at low-to-medium frequency only, so nothing reads as
// fine-scale jaggedness.
// World scale: the shaping below is computed in 1x space, then stretched 10x
// in both axes, so the island is 10x larger with identical relative shape
// while the mesh keeps the same face density.
const SCALE = 10;
function heightAt(x, z) {
  return SCALE * heightShape(x / SCALE, z / SCALE);
}

function heightShape(x, z) {
  // Domain warp: coast, plains and ranges all flow with the warp instead of
  // following circles or a grid.
  const wx = x + 52 * fbm(noiseW, x * 0.0033 + 31, z * 0.0033 - 17, 3);
  const wz = z + 52 * fbm(noiseW, x * 0.0033 - 71, z * 0.0033 + 44, 3);

  // Shore boundary: mean radius corrected by slow noise, so the coast has
  // bays, headlands and spits instead of one circle.
  const shoreR = 265 + 95 * fbm(noiseS, x * 0.0026 + 40, z * 0.0026 - 60, 3);
  const sd = shoreR - Math.hypot(x, z); // > 0 inland, < 0 at sea

  // Rolling coastal lowlands, broad and gentle, with slow-mask flatlands
  // pressed down to ~3 m so the shore reads as open flats.
  let terr = 3.2 + 2.6 * fbm(noiseB, wx * 0.0042 + 12, wz * 0.0042 - 8, 3);
  const plainMask = smoothstep(0.30, 0.58, fbm(noiseP, x * 0.0017 + 210, z * 0.0017 + 130, 3));
  terr = mix(terr, 3.8 + 0.8 * fbm(noiseB, wx * 0.006, wz * 0.006, 2),
               plainMask * (1 - smoothstep(4.6, 7.4, terr)));

  // Mountain ranges: ridged crests give several peaks; the mask keeps them
  // inland so a wide flat coastal zone remains everywhere.
  const ridge = ridged(noiseA, wx * 0.004, wz * 0.004, 4);
  const mMask = smoothstep(-0.10, 0.35, fbm(noiseM, wx * 0.0015 + 61, wz * 0.0015 - 37, 3))
              * smoothstep(40, 150, sd);
  terr += mMask * (8 + 95 * Math.max(0, ridge));

  // High benches: snap mid-to-high terrain onto 9 m contour steps inside slow
  // mask blobs, making flat plateaus partway up the mountain and on its top.
  const benchMask = smoothstep(0.20, 0.42, fbm(noiseP, wx * 0.0019 - 15, wz * 0.0019 + 88, 3));
  const snapped = Math.round((terr - 1.6) / 9) * 9 + 1.6;
  terr = mix(terr, snapped, benchMask * smoothstep(5, 12, terr));

  // Wide coastal transition lifts the land out of the sea; its width varies
  // with the coastal terrain height, so beaches range from narrow strips to
  // broad open flats instead of one uniform band.
  const land = smoothstep(-55, 55, sd);
  return -1.6 + (terr + 1.6) * land;
}

