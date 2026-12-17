import * as THREE from 'three';
import { createItemModels } from './item-models.js';
import { buildFurnaceModel, updateFurnaceFire, FURNACE_BODY_PROFILE } from './furnace-model.js';
import { BlockyPlayer } from './player-models.js';
import { MultiplayerClient } from './multiplayer.js';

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

// ---------------- Scene ----------------
const scene = new THREE.Scene();
// Distance fog: three.js fades every fragment by its view-space depth (the
// same info a depth map carries), smoothly between near and far â€” a gradient,
// not a cutoff. Near is almost at the player so the island's own terrain,
// not just the open water, sits inside the visible part of the gradient.
scene.fog = new THREE.Fog(0xffffff, 10, 1000);

// Cap how far the fog can wash out color: even fully distant surfaces keep
// half their own color instead of dissolving into pure white.
const FOG_MAX = 0.5;
function capFog(material) {
  material.onBeforeCompile = (shader) => {
    // onBeforeCompile runs before #include lines are resolved, so patch the
    // chunk marker itself: same as the built-in fog, clamped to FOG_MAX.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <fog_fragment>',
      `#ifdef USE_FOG
        float fogFactor = min( smoothstep( fogNear, fogFar, vFogDepth ), ${FOG_MAX} );
        gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );
      #endif`
    );
  };
}

const camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.1, 20000);
camera.rotation.order = 'YXZ';

// preserveDrawingBuffer lets the verification script capture preview shots.
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);

const hemi = new THREE.HemisphereLight(0xcfe5ff, 0x8f7a5a, 1.1);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1d6, 2.4);
sun.position.set(120, 180, 60);
scene.add(sun);
const moonLight = new THREE.DirectionalLight(0xb8c8e6, 0);
moonLight.position.set(-120, -180, -60);
scene.add(moonLight);

// ---------------- Sky: sun, moon, stars, day/night cycle ----------------
// One full day is DAY_LENGTH seconds of play time. timeOfDay runs 0..1 with
// 0 = sunrise, 0.25 = noon, 0.5 = sunset, 0.75 = midnight. The sun rides a
// circle through the zenith (any plane containing the up axis does, so a
// single cos/sin pair gives it a real arc); the moon sits on the exact
// opposite side, and a point-sphere of stars fades in once the sun is down.
const DAY_LENGTH = 600; // seconds per full cycle: 5 min day + 5 min night
let timeOfDay = 0.30; // start in morning light
const ORBIT_TILT = 0.5; // leans the orbit off the X axis so it isn't flat-on
const ORBIT_DIST = 6200; // well inside the camera far plane, outside everything else

const skyColor = new THREE.Color(); // live background + fog color
scene.background = skyColor;

const SKY = {
  day: new THREE.Color(0x8ec7e8),
  dusk: new THREE.Color(0xe07a4f),
  night: new THREE.Color(0x0a1230),
  hemiDay: new THREE.Color(0xcfe5ff),
  hemiNight: new THREE.Color(0x2a3a5e),
  groundDay: new THREE.Color(0x8f7a5a),
  groundNight: new THREE.Color(0x241d16),
  sunNoon: new THREE.Color(0xfff1d6),
  sunLow: new THREE.Color(0xff9a4d),
};

const sunMesh = new THREE.Mesh(
  new THREE.SphereGeometry(430, 24, 16),
  new THREE.MeshBasicMaterial({ color: 0xffe9b0, fog: false })
);
scene.add(sunMesh);
const moonMesh = new THREE.Mesh(
  new THREE.SphereGeometry(300, 24, 16),
  new THREE.MeshBasicMaterial({ color: 0xd9dee6, fog: false })
);
scene.add(moonMesh);

// Uniform directions on the sphere via inverse-cosine sampling; brightness
// varies per star so the field doesn't read as one flat tone.
const stars = (() => {
  const N = 1300;
  const posArr = new Float32Array(N * 3);
  const colArr = new Float32Array(N * 3);
  const rng = mulberry32(4242);
  for (let i = 0; i < N; i++) {
    const u = rng() * 2 - 1;
    const phi = rng() * Math.PI * 2;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    posArr[i * 3] = s * Math.cos(phi) * 8600;
    posArr[i * 3 + 1] = u * 8600;
    posArr[i * 3 + 2] = s * Math.sin(phi) * 8600;
    const b = 0.45 + 0.55 * rng();
    colArr[i * 3] = b; colArr[i * 3 + 1] = b; colArr[i * 3 + 2] = b;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
  const mat = new THREE.PointsMaterial({
    size: 2.4, sizeAttenuation: false, vertexColors: true,
    transparent: true, opacity: 0, depthWrite: false, fog: false
  });
  return new THREE.Points(geo, mat);
})();
scene.add(stars);

const sunDir = new THREE.Vector3();
function updateSky(dt) {
  timeOfDay = (timeOfDay + dt / DAY_LENGTH) % 1;
  const az = timeOfDay * Math.PI * 2;
  const el = Math.sin(az); // -1 nadir .. +1 zenith
  sunDir.set(Math.cos(az) * Math.cos(ORBIT_TILT), el, Math.cos(az) * Math.sin(ORBIT_TILT));

  sunMesh.position.copy(sunDir).multiplyScalar(ORBIT_DIST);
  moonMesh.position.copy(sunDir).multiplyScalar(-ORBIT_DIST);
  sun.position.copy(sunDir).multiplyScalar(600);
  moonLight.position.copy(sunDir).multiplyScalar(-600);

  // Daylight factor drives light intensity and colors; nightT rises only
  // once the sun is properly down, so dusk keeps some warmth instead of
  // jumping straight to star-level darkness.
  const dayT = smoothstep(-0.06, 0.30, el);
  const nightT = smoothstep(-0.05, -0.35, el);
  const duskT = smoothstep(-0.30, -0.03, el) * (1 - smoothstep(0.06, 0.35, el));

  sun.intensity = 2.4 * smoothstep(-0.10, 0.12, el);
  sun.color.lerpColors(SKY.sunLow, SKY.sunNoon, smoothstep(0.0, 0.45, el));
  moonLight.intensity = 0.4 * nightT;
  hemi.intensity = mix(0.25, 1.1, dayT);
  hemi.color.lerpColors(SKY.hemiNight, SKY.hemiDay, dayT);
  hemi.groundColor.lerpColors(SKY.groundNight, SKY.groundDay, dayT);

  // Sky and fog share one color: night -> dusk band near the horizon -> day.
  skyColor.copy(SKY.night).lerp(SKY.dusk, duskT).lerp(SKY.day, dayT);
  scene.fog.color.copy(skyColor);

  stars.material.opacity = 0.95 * nightT;
  stars.rotation.y += dt * 0.015;

  // Night dimmer. The canopy reads dark because of its low albedo while sand
  // and grass reflect several times more, so plain light levels leave bright
  // ground washed out. Scale ground materials down to the canopy's level and
  // tint the billboards to match: a basic material ignores lights entirely,
  // so without this the baked daytime sprites would glow at midnight.
  const nightDim = 1 - 0.62 * nightT;
  terrainMat.color.setScalar(nightDim);
  waterMat.color.copy(WATER_BASE).multiplyScalar(nightDim);
  if (treeBillboards.length || foliageBillboardMeshes.length) {
    // Match the baked daytime sprite to the live light level (normalized
    // against full daylight) so the LOD sprites fade with the scene instead
    // of glowing at night. The floor keeps deep night just dark, not black.
    const lum = THREE.MathUtils.clamp(
      (sun.intensity + 0.55 * moonLight.intensity + 0.9 * hemi.intensity) / 3.39,
      0.10, 1.0);
    for (const bb of treeBillboards) bb.material.color.setRGB(lum, lum, lum);
    for (const bb of foliageBillboardMeshes) bb.material.color.setRGB(lum, lum, lum);
  }
}

// ---------------- Terrain mesh + vertex colors ----------------
const heights = new Float32Array((SEGMENTS + 1) * (SEGMENTS + 1));
const terrainGeo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, SEGMENTS, SEGMENTS);
terrainGeo.rotateX(-Math.PI / 2);

let maxH = -Infinity;
{
  const pos = terrainGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const h = heightAt(pos.getX(i), pos.getZ(i));
    pos.setY(i, h);
    heights[i] = h;
    if (h > maxH) maxH = h;
  }
  terrainGeo.computeVertexNormals();
}

// Color rules:
//   h <= sandTop (near water) -> beige sand
//   above sandTop and flat     -> green grass
//   steep (slope >= threshold) -> grey rock
//   h >= snowLine              -> white snow
const SAND = [0.91, 0.85, 0.66];
const SAND_DEEP = [0.55, 0.48, 0.34];
const GRASS = [0.33, 0.58, 0.22];
const ROCK = [0.44, 0.43, 0.41];
const SNOW = [0.96, 0.97, 0.98];

// Height thresholds are world meters at the 10x scale: 10x the 1x values,
// so the color bands keep the same proportion of the island. (Slope-based
// rock is scale-invariant because gradient magnitude is unchanged.)
const SAND_TOP = 34;
const SNOW_LINE = Math.max(16, maxH * 0.78);
// slope = |grad h| = tan(angle), so 0.6 is a 60% grade (~31 deg). Grey
// blends in below that and is fully rock from 60% steeper.
const ROCK_SLOPE_LO = 0.4;
const ROCK_SLOPE_HI = 0.6;

const colors = new Float32Array(terrainGeo.attributes.position.count * 3);
{
  const pos = terrainGeo.attributes.position;
  const nrm = terrainGeo.attributes.normal;
  for (let i = 0; i < pos.count; i++) {
    const h = heights[i];
    const ny = Math.max(nrm.getY(i), 1e-4);
    const slope = Math.sqrt(Math.max(0, 1 / (ny * ny) - 1)); // gradient magnitude
    const v = 0.94 + 0.12 * fbm(noiseA, pos.getX(i) * 0.002 + 9, pos.getZ(i) * 0.002, 3);

    let r = mix(SAND_DEEP[0], SAND[0], smoothstep(-15, -2, h));
    let g = mix(SAND_DEEP[1], SAND[1], smoothstep(-15, -2, h));
    let b = mix(SAND_DEEP[2], SAND[2], smoothstep(-15, -2, h));

    const grassT = smoothstep(SAND_TOP - 14, SAND_TOP + 6, h);
    r = mix(r, GRASS[0], grassT); g = mix(g, GRASS[1], grassT); b = mix(b, GRASS[2], grassT);

    const rockT = smoothstep(ROCK_SLOPE_LO, ROCK_SLOPE_HI, slope);
    r = mix(r, ROCK[0], rockT); g = mix(g, ROCK[1], rockT); b = mix(b, ROCK[2], rockT);

    const snowT = smoothstep(SNOW_LINE - 20, SNOW_LINE + 20, h);
    r = mix(r, SNOW[0], snowT); g = mix(g, SNOW[1], snowT); b = mix(b, SNOW[2], snowT);

    colors[i * 3] = r * v;
    colors[i * 3 + 1] = g * v;
    colors[i * 3 + 2] = b * v;
  }
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

// ---------------- Ground detail textures ----------------
// Vertex colors vary only at hundreds of meters, so at walking distance the
// ground shades as one smooth, flat sheet. Two seamless 1024 px tiles fill
// the gap: a color overlay multiplied into the vertex colors (patchy soil,
// grass tufts) and a normal map built from the same field so the small-scale
// relief perturbs the lighting per-pixel instead of reading flat.
//
// The shared Perlin wraps every 256 lattice cells, which caps a seamlessly
// tiling texture's coarsest feature at T/256 pixels. These layers instead use
// value noise on a small wrapping lattice, so every fBm octave stays a whole
// number of cells over one lattice period and the tiles wrap exactly.
const DETAIL_TEX = 1024;   // tile resolution in pixels
const DETAIL_TILE_M = 16;  // one tile spans this many world meters
const DETAIL_RELIEF = 0.05; // meters of virtual relief the normal map implies

// Value noise whose lattice wraps every `period` cells. Sampling a domain of
// exactly one period makes any integer-frequency fBm built from it tile.
function makeTileNoise(seed, period) {
  const rand = mulberry32(seed);
  const hash = new Float32Array(period * period);
  for (let i = 0; i < hash.length; i++) hash[i] = rand();
  const at = (ix, iy) => hash[
    (((ix % period) + period) % period) * period + (((iy % period) + period) % period)];
  const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);
  return function (x, y) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const u = fade(fx), v = fade(fy);
    const a = at(ix, iy), b = at(ix + 1, iy), c = at(ix, iy + 1), d = at(ix + 1, iy + 1);
    return mix(a, b, u) * (1 - v) + mix(c, d, u) * v;
  };
}

function fbmTile(noise, x, y, octaves) {
  let value = 0, amp = 1, freq = 1, total = 0;
  for (let i = 0; i < octaves; i++) {
    value += amp * noise(x * freq, y * freq);
    total += amp;
    amp *= 0.5;
    freq *= 2;
  }
  return value / total * 2 - 1; // centered, roughly [-1, 1]
}

const detailHeight = new Float32Array(DETAIL_TEX * DETAIL_TEX);
{
  // Coarse layer: 2 m, 1 m and 0.5 m soil/grass patches.
  const noiseCoarse = makeTileNoise(4711, 8);
  // Fine layer: 25 cm down to 3 cm grain and pebble detail.
  const noiseFine = makeTileNoise(9301, 64);
  for (let j = 0; j < DETAIL_TEX; j++) {
    for (let i = 0; i < DETAIL_TEX; i++) {
      const x8 = i * 8 / DETAIL_TEX, y8 = j * 8 / DETAIL_TEX;
      const x64 = i * 64 / DETAIL_TEX, y64 = j * 64 / DETAIL_TEX;
      const coarse = fbmTile(noiseCoarse, x8, y8, 3);
      const fine = fbmTile(noiseFine, x64, y64, 4);
      detailHeight[j * DETAIL_TEX + i] = 0.6 * coarse + 0.4 * fine;
    }
  }
}

function makeDetailColorTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = DETAIL_TEX;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(DETAIL_TEX, DETAIL_TEX);
  const d = img.data;
  for (let i = 0; i < detailHeight.length; i++) {
    const h = detailHeight[i];
    // Luminance stays centered near 1 so the biome colors underneath survive:
    // the map multiplies the vertex colors rather than replacing them. A mild
    // warm/cool tilt keeps the mottling from reading as plain gray noise.
    const lum = Math.min(Math.max(0.86 + 0.30 * h, 0), 1.15);
    const clampByte = (v) => Math.max(0, Math.min(255, Math.round(v)));
    d[i * 4] = clampByte(255 * lum * (1 + 0.07 * h));
    d[i * 4 + 1] = clampByte(255 * lum * (1 + 0.02 * h));
    d[i * 4 + 2] = clampByte(255 * lum * (1 - 0.09 * h));
    d[i * 4 + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

function makeDetailNormalTexture() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = DETAIL_TEX;
  const ctx = cv.getContext('2d');
  const img = ctx.createImageData(DETAIL_TEX, DETAIL_TEX);
  const d = img.data;
  const texelM = DETAIL_TILE_M / DETAIL_TEX; // meters per texel
  for (let j = 0; j < DETAIL_TEX; j++) {
    for (let i = 0; i < DETAIL_TEX; i++) {
      const i0 = (i - 1 + DETAIL_TEX) % DETAIL_TEX, i1 = (i + 1) % DETAIL_TEX;
      const j0 = (j - 1 + DETAIL_TEX) % DETAIL_TEX, j1 = (j + 1) % DETAIL_TEX;
      const g = (a, b) => (a - b) * DETAIL_RELIEF / (2 * texelM);
      // Tangent-space normal from the height field's slopes, OpenGL convention.
      const nx = -g(detailHeight[j * DETAIL_TEX + i1], detailHeight[j * DETAIL_TEX + i0]);
      const ny = -g(detailHeight[j1 * DETAIL_TEX + i], detailHeight[j0 * DETAIL_TEX + i]);
      const inv = 1 / Math.sqrt(nx * nx + ny * ny + 1);
      d[(j * DETAIL_TEX + i) * 4] = Math.round((nx * inv * 0.5 + 0.5) * 255);
      d[(j * DETAIL_TEX + i) * 4 + 1] = Math.round((ny * inv * 0.5 + 0.5) * 255);
      d[(j * DETAIL_TEX + i) * 4 + 2] = Math.round((inv * 0.5 + 0.5) * 255);
      d[(j * DETAIL_TEX + i) * 4 + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

const groundDetailTex = makeDetailColorTexture();
const groundDetailNrm = makeDetailNormalTexture();
// Repeat every DETAIL_TILE_M meters so the detail keeps a constant size while
// walking; anisotropy keeps grazing views from blurring into flat bands.
const groundRepeat = WORLD_SIZE / DETAIL_TILE_M;
for (const tex of [groundDetailTex, groundDetailNrm]) {
  tex.repeat.set(groundRepeat, groundRepeat);
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
}

const terrainMat = new THREE.MeshStandardMaterial({
  vertexColors: true, roughness: 1, metalness: 0,
  map: groundDetailTex,
  normalMap: groundDetailNrm,
});
capFog(terrainMat);
const terrain = new THREE.Mesh(terrainGeo, terrainMat);
scene.add(terrain);

// Height lookup for physics, matching the rendered mesh exactly.
// After rotateX(-PI/2), PlaneGeometry rows run from z = -W/2 up to +W/2
// (row iy is at z = -W/2 + iy*cell), and each cell is split by the
// index buffer into triangles (h00,h01,h10) and (h01,h11,h10) â€” the
// barycentric formulas below reproduce the GPU's linear interpolation.
function sampleTerrain(x, z) {
  const gx = THREE.MathUtils.clamp((x + WORLD_SIZE / 2) / WORLD_SIZE * SEGMENTS, 0, SEGMENTS);
  const gz = THREE.MathUtils.clamp((z + WORLD_SIZE / 2) / WORLD_SIZE * SEGMENTS, 0, SEGMENTS);
  const ix = Math.min(Math.floor(gx), SEGMENTS - 1);
  const iz = Math.min(Math.floor(gz), SEGMENTS - 1);
  const fx = gx - ix, fz = gz - iz;
  const s = SEGMENTS + 1;
  const h00 = heights[iz * s + ix], h10 = heights[iz * s + ix + 1];
  const h01 = heights[(iz + 1) * s + ix], h11 = heights[(iz + 1) * s + ix + 1];
  if (fx + fz <= 1) {
    return h00 * (1 - fx - fz) + h01 * fz + h10 * fx;
  }
  return h01 * (1 - fx) + h11 * (fx + fz - 1) + h10 * (1 - fz);
}

// Spawn point: first comfortable grassy spot on a ring scan, found here
// (before the scenery loops) so the cabin and its clearing can be placed
// relative to it.
function findSpawn() {
  for (let r = 240; r <= ISLAND_RADIUS * 0.8; r += 60) {
    for (let a = 0; a < Math.PI * 2; a += 0.5) {
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      const h = sampleTerrain(x, z);
      if (h > 18 && h < 100) return [x, h, z];
    }
  }
  return [0, sampleTerrain(0, 0), 0];
}
const SPAWN = findSpawn();

// Terrain slope magnitude (|grad h|) sampled from the same height field the
// player walks on. Also used to decide what reads as green ground rather than
// grey rock/sand so scattered scenery stays off beaches and steep faces.
function terrainSlopeAt(x, z, e = 2) {
  const gx = (sampleTerrain(x + e, z) - sampleTerrain(x - e, z)) / (2 * e);
  const gz = (sampleTerrain(x, z + e) - sampleTerrain(x, z - e)) / (2 * e);
  return Math.hypot(gx, gz);
}
// Green ground: above the beach band, below the snow blend, and gentler than
// the slope where the terrain colour starts turning to grey rock.
function isGreenGround(x, z, slopeLimit = 0.45) {
  const h = sampleTerrain(x, z);
  if (h < SAND_TOP + 4 || h > SNOW_LINE - 24) return false;
  return terrainSlopeAt(x, z) <= slopeLimit;
}

// ---------------- Trees ----------------
// Four species share one instanced pipeline: each owns a trunk and a canopy
// geometry, its own pair of InstancedMeshes, its own baked billboard sprite
// and its own zone weights in the spawn lattice. Chop/fall state, colliders
// and the tip-lie-shrink animation are identical for all of them â€” a felled
// tree falls the same way no matter what grew on it.
// Placement: a jittered lattice (never a visible grid) whose per-cell
// acceptance is gated by the zone weights, so forests arrive in patches
// with bare gaps and dense thickets instead of uniform random scatter.
// Eligibility fades out before the rock, sand and snow color bands, so trees
// stand on grass only.
const TREE_MAX_DENSITY = 1 / 480; // peak trees per m^2, an eighth of the old 1/60
const TREE_SCALE = 5; // world-scale bump: the ~10 m models read ~50 m here
const BILLBOARD_DIST = 300; // meters: past this, trees render as camera-facing sprites
const CHOP_HITS = 20; // axe swings needed to fell a tree
const trees = []; // per-tree chop/fall state; tree.sp picks the species, tree.inst its slot in that species' meshes
let treeCount = 0;
let treeDebug = null;
let treePositions = []; // sample of world positions, for underside inspection
let treeBillboards = []; // LOD sprite meshes for trees past BILLBOARD_DIST
const foliageBillboardMeshes = []; // LOD sprite meshes for ground foliage, same swap distance as trees

// Merge geometries (indexed or flat) into a single instanced part.
function mergeParts(geos) {
  let posLen = 0, idxLen = 0;
  for (const g of geos) {
    posLen += g.attributes.position.count * 3;
    idxLen += g.index ? g.index.count : g.attributes.position.count;
  }
  const pos = new Float32Array(posLen);
  const nrm = new Float32Array(posLen);
  const uv = new Float32Array((posLen / 3) * 2);
  const idx = new Uint32Array(idxLen);
  let po = 0, io = 0, uo = 0;
  for (const g of geos) {
    const n = g.attributes.position.count;
    pos.set(g.attributes.position.array, po);
    nrm.set(g.attributes.normal.array, po);
    // Preserve texture coordinates when the source parts carry them (tree
    // bark / needle / leaf maps rely on this); untextured ribbon parts just
    // get zeroed UVs so the shared instanced vertex layout stays valid.
    if (g.attributes.uv) uv.set(g.attributes.uv.array, uo);
    if (g.index) {
      for (let i = 0; i < g.index.count; i++) idx[io + i] = g.index.array[i] + po / 3;
      io += g.index.count;
    } else {
      for (let i = 0; i < n; i++) idx[io + i] = i + po / 3;
      io += n;
    }
    po += n * 3; uo += n * 2;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

// ---- Procedural surface textures for the four tree species ----------------
// Painted once into small canvases and mapped onto the instanced trunk and
// canopy geometry (mergeParts preserves their UVs). Each species gets its own
// bark and foliage map: pine/spruce needle mottling + furrowed bark, birch
// cream bark with dark lenticels, maple fissured bark and autumn leaf dapple.
const TREE_BARK_PALETTES = {
  pine:   { base: [106, 74, 51], dark: [43, 27, 18], light: [172, 121, 80], style: 'plates' },
  birch:  { base: [231, 223, 207], dark: [52, 45, 40], light: [251, 247, 238], style: 'lenticels' },
  maple:  { base: [111, 73, 50], dark: [48, 30, 20], light: [164, 112, 73], style: 'fissures' },
  spruce: { base: [91, 60, 41], dark: [38, 24, 17], light: [138, 96, 63], style: 'flakes' },
};
const TREE_LEAF_PALETTES = {
  pine:   { base: [49, 96, 53], dark: [19, 46, 27], light: [91, 139, 79], accent: [124, 154, 89], style: 'needles' },
  birch:  { base: [157, 185, 83], dark: [95, 128, 55], light: [204, 216, 114], accent: [229, 220, 124], style: 'leaves' },
  maple:  { base: [193, 86, 31], dark: [128, 44, 21], light: [244, 151, 48], accent: [230, 187, 63], style: 'leaves' },
  spruce: { base: [31, 69, 39], dark: [10, 32, 19], light: [62, 105, 69], accent: [88, 131, 92], style: 'needles' },
};
const cssRgb = (c, a = 1) => 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';

function makeBarkTexture(species) {
  const P = TREE_BARK_PALETTES[species];
  const cv = document.createElement('canvas'); cv.width = 128; cv.height = 256;
  const c = cv.getContext('2d');
  const rng = mulberry32((0xba4c000 ^ species.length * 7919 ^ species.charCodeAt(0) * 131) | 0);
  c.fillStyle = cssRgb(P.base); c.fillRect(0, 0, 128, 256);
  // Broad soft colour patches so no patch of bark is one flat tone.
  for (let i = 0; i < 34; i++) {
    const col = rng() < 0.55 ? P.light : P.dark;
    c.fillStyle = cssRgb(col, 0.06 + rng() * 0.12);
    c.beginPath(); c.ellipse(rng() * 160 - 16, rng() * 280 - 12, 6 + rng() * 22, 18 + rng() * 52, (rng() - 0.5) * 0.5, 0, Math.PI * 2); c.fill();
  }
  if (P.style === 'lenticels') {
    // Birch: characteristic dark horizontal breathing slits and knots.
    for (let i = 0; i < 44; i++) {
      const x = rng() * 128, y = rng() * 256, len = 4 + rng() * 30, th = 0.6 + rng() * 1.9;
      c.save(); c.translate(x, y); c.rotate((rng() - 0.5) * 0.16 + (x > 100 ? 0.12 : -0.08));
      c.fillStyle = cssRgb(P.dark, 0.30 + rng() * 0.48);
      c.beginPath(); c.ellipse(0, 0, len / 2, th, 0, 0, Math.PI * 2); c.fill();
      if (rng() < 0.35) { c.fillStyle = cssRgb(P.light, 0.5); c.beginPath(); c.ellipse(-len * 0.08, -th - 0.4, len * 0.35, 0.45, 0, 0, Math.PI * 2); c.fill(); }
      c.restore();
    }
    for (let i = 0; i < 5; i++) { // dark branch-scar knots
      const x = rng() * 128, y = rng() * 256, rx = 2.5 + rng() * 4;
      c.fillStyle = cssRgb(P.dark, 0.45 + rng() * 0.25); c.beginPath(); c.ellipse(x, y, rx, rx * (0.45 + rng() * 0.4), (rng() - 0.5), 0, Math.PI * 2); c.fill();
      c.strokeStyle = cssRgb(P.dark, 0.25); c.lineWidth = 0.8; c.beginPath(); c.ellipse(x, y, rx * 1.7, rx * 0.8, 0.1, 0, Math.PI * 2); c.stroke();
    }
    for (let i = 0; i < 46; i++) { // faint grey/ochre weather streaks
      const col = rng() < 0.5 ? [166, 151, 128] : [203, 193, 171];
      c.fillStyle = cssRgb(col, 0.08 + rng() * 0.14);
      c.fillRect(rng() * 128, rng() * 256, 1 + rng() * 2, 12 + rng() * 38);
    }
  } else {
    // Bark furrows: wavy dark fissures of varying weight plus lit ridges.
    const count = P.style === 'plates' ? 24 : P.style === 'flakes' ? 38 : 27;
    for (let i = 0; i < count; i++) {
      let x = rng() * 128, y = -18 + rng() * 70, len = P.style === 'flakes' ? 30 + rng() * 90 : 70 + rng() * 190, w = P.style === 'plates' ? 1.4 + rng() * 3.8 : 0.9 + rng() * 2.6;
      const drift = (rng() - 0.5) * 0.45;
      c.strokeStyle = cssRgb(P.dark, 0.38 + rng() * 0.42); c.lineWidth = w; c.lineCap = 'round';
      const pts = []; c.beginPath(); c.moveTo(x, y); pts.push([x, y]);
      for (let s = 0; s < 9; s++) { x += (rng() - 0.5) * 8 + drift * 4; y += len / 9; if (y > 266) break; c.lineTo(x, y); pts.push([x, y]); }
      c.stroke();
      if (pts.length > 3) { // bright lip on one side gives the furrow depth
        c.strokeStyle = cssRgb(P.light, 0.16 + rng() * 0.20); c.lineWidth = w * 0.55;
        c.beginPath(); for (let k = 0; k < pts.length; k++) { const px = pts[k][0] + w + 0.8 + Math.sin(k * 1.7) * 0.5, py = pts[k][1]; if (k === 0) c.moveTo(px, py); else c.lineTo(px, py); } c.stroke();
      }
    }
    if (P.style === 'plates') { // pine: chunky cross-cracks dividing bark into scaly plates
      for (let i = 0; i < 52; i++) {
        const x = rng() * 128, y = rng() * 256, len = 5 + rng() * 18;
        c.strokeStyle = cssRgb(P.dark, 0.24 + rng() * 0.30); c.lineWidth = 0.7 + rng() * 1.5;
        c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x + len * 0.5, y + (rng() - 0.5) * 4, x + len, y + (rng() - 0.5) * 3); c.stroke();
      }
      for (let i = 0; i < 22; i++) { c.fillStyle = cssRgb(P.light, 0.10 + rng() * 0.12); c.beginPath(); c.ellipse(rng() * 128, rng() * 256, 3 + rng() * 6, 6 + rng() * 13, (rng() - 0.5) * 0.5, 0, Math.PI * 2); c.fill(); }
    } else if (P.style === 'flakes') { // spruce: many small flaking scales
      for (let i = 0; i < 74; i++) {
        const x = rng() * 128, y = rng() * 256, len = 3 + rng() * 12;
        c.strokeStyle = rng() < 0.5 ? cssRgb(P.dark, 0.26 + rng() * 0.32) : cssRgb(P.light, 0.16 + rng() * 0.22); c.lineWidth = 0.7 + rng() * 1.2;
        c.beginPath(); c.moveTo(x, y); c.lineTo(x + (rng() - 0.5) * len, y + len); c.stroke();
      }
    } else { // maple: mossy flecks in the furrows
      for (let i = 0; i < 18; i++) { c.fillStyle = 'rgba(91,113,58,' + (0.06 + rng() * 0.10) + ')'; c.beginPath(); c.ellipse(rng() * 128, rng() * 256, 4 + rng() * 13, 9 + rng() * 26, 0.25, 0, Math.PI * 2); c.fill(); }
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(P.style === 'lenticels' ? 2 : 2, P.style === 'flakes' ? 1.3 : 1.7);
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  tex.needsUpdate = true;
  return tex;
}

function makeLeafTexture(species) {
  const P = TREE_LEAF_PALETTES[species];
  const cv = document.createElement('canvas'); cv.width = 128; cv.height = 128;
  const c = cv.getContext('2d');
  const rng = mulberry32((0x1eaf000 ^ species.length * 6151 ^ species.charCodeAt(0) * 197) | 0);
  c.fillStyle = cssRgb(P.base); c.fillRect(0, 0, 128, 128);
  // Soft light/dark foliage clouds first.
  for (let i = 0; i < 30; i++) {
    const col = rng() < 0.5 ? P.light : P.dark;
    c.fillStyle = cssRgb(col, 0.10 + rng() * 0.15);
    c.beginPath(); c.ellipse(rng() * 128, rng() * 128, 8 + rng() * 20, 6 + rng() * 16, rng() * 3.14, 0, Math.PI * 2); c.fill();
  }
  if (P.style === 'needles') {
    // Hundreds of short needle strokes give a dense, bristly conifer surface.
    for (let i = 0; i < 520; i++) {
      const x = rng() * 128, y = rng() * 128, len = 3 + rng() * 8;
      const ang = Math.PI * 0.5 + (rng() - 0.5) * 2.4 + Math.sin(y * 0.11 + x * 0.05) * 0.25;
      c.strokeStyle = rng() < 0.48 ? cssRgb(P.light, 0.20 + rng() * 0.38) : rng() < 0.86 ? cssRgb(P.dark, 0.24 + rng() * 0.35) : cssRgb(P.accent, 0.20 + rng() * 0.28);
      c.lineWidth = 0.6 + rng() * 1.25; c.lineCap = 'round';
      c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len); c.stroke();
    }
    for (let i = 0; i < 20; i++) { c.fillStyle = cssRgb(P.accent, 0.14 + rng() * 0.16); c.beginPath(); c.ellipse(rng() * 128, rng() * 128, 2 + rng() * 5, 5 + rng() * 11, (rng() - 0.5), 0, Math.PI * 2); c.fill(); }
  } else {
    // Broadleaf: overlapping little leaf/leaflet dabs in light, shade and accent.
    const cols = [P.light, P.dark, P.base, P.accent, P.light, P.dark];
    for (let i = 0; i < 260; i++) {
      const x = rng() * 128, y = rng() * 128, r = 1.1 + rng() * 3.2;
      const col = rng() < 0.42 ? P.light : rng() < 0.80 ? P.dark : P.accent;
      c.save(); c.translate(x, y); c.rotate(rng() * Math.PI);
      c.fillStyle = cssRgb(col, 0.22 + rng() * 0.38);
      c.beginPath(); c.ellipse(0, 0, r * 1.8, r * 0.82, 0, 0, Math.PI * 2); c.fill();
      if (rng() < 0.28) { c.strokeStyle = cssRgb(P.dark, 0.25); c.lineWidth = 0.5; c.beginPath(); c.moveTo(-r * 1.4, 0); c.lineTo(r * 1.4, 0); c.stroke(); }
      c.restore();
    }
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  tex.needsUpdate = true;
  return tex;
}

// Geometry helpers for the richer tree models.
const treePart = (geo, o = {}) => {
  const s = o.s ?? [1, 1, 1]; geo.scale(...(Array.isArray(s) ? s : [s, s, s]));
  if (o.rz) geo.rotateZ(o.rz); if (o.rx) geo.rotateX(o.rx); if (o.ry) geo.rotateY(o.ry);
  if (o.pos) geo.translate(o.pos[0], o.pos[1], o.pos[2]);
  return geo;
};
// Tapered limb (open cylinder) stretched between two points in tree-local space.
const treeLimb = (sx, sy, sz, ex, ey, ez, rTop, rBot, sides = 6, hSeg = 1, open = true) => {
  const a = new THREE.Vector3(sx, sy, sz), b = new THREE.Vector3(ex, ey, ez), d = b.clone().sub(a), len = d.length();
  const g = new THREE.CylinderGeometry(rTop, rBot, len, sides, hSeg, open);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
  g.applyMatrix4(new THREE.Matrix4().compose(a.clone().addScaledVector(d, 0.5), q, new THREE.Vector3(1, 1, 1)));
  return g;
};
// Flared root buttresses radiating around the buried trunk foot at ground level.
const treeRoots = (count, len, rad, sides, y = 0.93, inset = 0.27) => {
  const out = [];
  for (let k = 0; k < count; k++) {
    const a = k * Math.PI * 2 / count + 0.23;
    const g = new THREE.ConeGeometry(rad, len, sides, 1, false);
    g.rotateZ(-Math.PI / 2 - 0.10); g.rotateY(a);
    g.translate(Math.cos(a) * inset, y, -Math.sin(a) * inset);
    out.push(g);
  }
  return out;
};
const treeLobes = (list, detail = 1) => mergeParts(list.map(([r, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0]) => {
  const g = new THREE.IcosahedronGeometry(r, detail);
  g.scale(sx, sy, sz); if (rx) g.rotateX(rx); if (ry) g.rotateY(ry); if (rz) g.rotateZ(rz);
  g.translate(x, y, z); return g;
}));

// Every species' main trunk is a closed cylinder (openEnded=false) with a
// solid bottom face: when a tree is felled and tips over, the underside of the
// trunk is a capped disk, never a see-through hole into the hollow mesh.
// trunkRB is the trunk's base radius; the fall pivot sits above it so a
// felled trunk lies with its underside resting on the ground instead of
// half in it. scale/sprH bound the size jitter and the billboard frame.
const SPECIES = [
  {
    id: 'pine',
    trunkColor: 0x6a4a33, canopyColor: 0x2f5d33,
    trunkRB: 0.34, scale: [0.85, 1.15], sprH: 11.2,
    // Scots-pine style: a tall tapered, subtly ridged-segment trunk with
    // flared root buttresses and branch stubs under a crown of seven layered
    // needle tiers. Each tier has a central skirt plus drooping side boughs,
    // with closed cone bases so the underside reads solid.
    trunk: (() => {
      const geos = [new THREE.CylinderGeometry(0.15, 0.39, 4.15, 9, 1, false).translate(0, 2.075, 0)];
      geos.push(...treeRoots(6, 0.64, 0.160, 5, 0.16, 0.19));
      for (let k = 0; k < 7; k++) {
        const a = k * 2.399 + 0.4, y = 2.25 + k * 0.24, reach = 0.52 + 0.18 * Math.sin(k * 1.7);
        geos.push(treeLimb(Math.cos(a) * 0.08, y, -Math.sin(a) * 0.08, Math.cos(a) * reach, y + 0.10, -Math.sin(a) * reach, 0.022, 0.085, 5, 1, true));
      }
      return mergeParts(geos);
    })(),
    canopy: (() => {
      const geos = [];
      const tiers = [[2.34, 2.12, 3.70, 7], [2.02, 2.02, 4.92, 7], [1.68, 1.92, 6.10, 7], [1.33, 1.82, 7.24, 7], [0.96, 1.72, 8.42, 7], [0.60, 1.68, 9.52, 6], [0.30, 1.28, 10.34, 6]];
      for (let ti = 0; ti < tiers.length; ti++) {
        const [r, h, y, sides] = tiers[ti];
        geos.push(new THREE.ConeGeometry(r, h, sides, 1, false).translate(0, y, 0));
        if (ti < 6) {
          for (let k = 0; k < 4; k++) {
            const a = k * Math.PI / 2 + ti * 0.62, br = r * 0.54, bh = h * 0.88;
            const g = new THREE.ConeGeometry(br, bh, 6, 1, false);
            g.rotateZ(-0.29); g.rotateY(a);
            g.translate(Math.cos(a) * r * 0.48, y - h * 0.035, -Math.sin(a) * r * 0.48);
            geos.push(g);
          }
        }
      }
      return mergeParts(geos);
    })(),
    trees: [],
  },
  {
    id: 'birch',
    trunkColor: 0xe9e1d0, canopyColor: 0x9cb852,
    trunkRB: 0.26, scale: [0.7, 1.0], sprH: 8.0,
    // Silver birch: pale bark with dark lenticels, a taller main stem plus two
    // leaning secondary stems, forked upper limbs and small root flares under
    // a loose, airy crown of eleven irregular faceted leaf clusters.
    trunk: (() => {
      const geos = [new THREE.CylinderGeometry(0.105, 0.245, 5.3, 9, 1, false).translate(0, 2.65, 0)];
      geos.push(treeLimb(-0.04, 1.35, 0.03, -0.66, 4.95, 0.22, 0.035, 0.115, 6, 4, true));
      geos.push(treeLimb(0.05, 1.25, -0.02, 0.60, 4.55, -0.36, 0.035, 0.105, 6, 4, true));
      geos.push(treeLimb(0.02, 3.40, 0.0, 0.92, 4.75, 0.35, 0.028, 0.070, 5, 2, true));
      geos.push(treeLimb(-0.02, 3.65, 0.0, -0.80, 5.05, -0.32, 0.026, 0.065, 5, 2, true));
      geos.push(treeLimb(0.0, 4.15, 0.02, 0.35, 5.75, 0.55, 0.022, 0.055, 5, 2, true));
      geos.push(treeLimb(0.0, 4.30, -0.03, -0.25, 6.10, -0.45, 0.020, 0.050, 5, 2, true));
      geos.push(...treeRoots(4, 0.44, 0.072, 5, 0.20, 0.14));
      return mergeParts(geos);
    })(),
    canopy: treeLobes([
      [1.55, 0.00, 4.85, 0.00, 1.05, 0.95, 1.05, 0.15, 0.3, 0.20],
      [1.22, 1.15, 5.00, 0.35, 1.05, 0.85, 0.95, 0.20, 0.5, 0.00],
      [1.25, -1.05, 4.75, -0.35, 0.95, 1.00, 1.08, -0.10, 0.2, 0.15],
      [1.05, 0.35, 5.95, 0.55, 1.00, 0.86, 1.00, 0.25, 0.9, -0.10],
      [1.10, -0.45, 5.75, 0.10, 0.90, 1.05, 0.95, -0.20, 0.4, 0.15],
      [0.90, 0.80, 6.50, -0.40, 0.95, 0.80, 0.90, 0.10, 0.7, 0.20],
      [0.95, -0.82, 5.55, -0.90, 0.95, 0.80, 0.95, -0.15, 0.3, -0.10],
      [0.82, 0.10, 4.00, -0.65, 1.00, 0.80, 0.95, 0.20, 0.8, 0.10],
      [0.82, -0.25, 4.15, 0.95, 1.00, 0.85, 0.90, -0.10, 0.2, 0.20],
      [0.80, 0.95, 5.75, 0.95, 0.90, 0.80, 0.85, 0.30, 0.6, -0.10],
      [0.75, -1.15, 6.15, 0.45, 0.90, 0.80, 0.90, -0.20, 0.4, 0.10],
    ], 1),
    trees: [],
  },
  {
    id: 'maple',
    trunkColor: 0x6f4a33, canopyColor: 0xc2571f,
    trunkRB: 0.42, scale: [0.8, 1.1], sprH: 7.8,
    // Autumn maple: a thick buttressed trunk with six flared roots, four big
    // forking scaffolds and twigs carrying a broad lobed crown of ten
    // irregular faceted leaf masses in rust, orange and gold.
    trunk: (() => {
      const geos = [new THREE.CylinderGeometry(0.255, 0.48, 3.0, 10, 1, false).translate(0, 1.5, 0)];
      geos.push(...treeRoots(6, 0.62, 0.175, 5, 0.16, 0.20));
      const limbs = [
        [1.38, 4.00, 0.45, 0.075, 0.19], [-1.35, 3.90, -0.32, 0.075, 0.19],
        [0.35, 4.15, -1.15, 0.070, 0.18], [-0.30, 3.85, 1.20, 0.070, 0.18],
      ];
      for (const [x, y, z, rt, rb] of limbs) geos.push(treeLimb(0, 2.05, 0, x, y, z, rt, rb, 7, 3, true));
      const twigs = [
        [0.68, 3.02, 0.22, 1.95, 4.25, 0.80, 0.040, 0.085], [-0.68, 3.00, -0.16, -1.90, 4.20, -0.88, 0.040, 0.085],
        [0.18, 3.15, -0.56, 0.62, 4.35, -1.92, 0.036, 0.080], [-0.15, 2.98, 0.60, -0.62, 4.25, 1.95, 0.036, 0.080],
      ];
      for (const [sx, sy, sz, ex, ey, ez, rt, rb] of twigs) geos.push(treeLimb(sx, sy, sz, ex, ey, ez, rt, rb, 5, 2, true));
      return mergeParts(geos);
    })(),
    canopy: treeLobes([
      [2.05, 0.00, 4.15, 0.00, 1.00, 0.82, 1.00, 0.00, 0.2, 0.05],
      [1.50, 1.65, 4.50, 0.45, 0.98, 0.82, 1.00, 0.10, 0.4, 0.00],
      [1.55, -1.60, 4.30, -0.45, 1.00, 0.84, 0.96, -0.10, 0.3, 0.10],
      [1.42, 0.20, 5.65, 0.15, 0.98, 0.84, 1.00, 0.15, 0.6, 0.00],
      [1.25, 0.45, 4.00, 1.35, 1.00, 0.82, 0.92, 0.20, 0.2, -0.10],
      [1.30, -0.30, 4.15, -1.50, 0.95, 0.80, 1.00, -0.15, 0.5, 0.10],
      [1.05, 1.25, 5.40, -0.55, 0.95, 0.82, 0.95, 0.25, 0.8, -0.10],
      [1.08, -1.25, 5.20, 0.50, 0.95, 0.82, 0.95, -0.15, 0.4, 0.10],
      [0.95, -0.85, 3.35, 0.75, 0.95, 0.78, 0.90, 0.10, 0.9, 0.20],
      [0.92, 0.95, 3.45, -0.75, 0.95, 0.80, 0.90, -0.20, 0.3, -0.10],
    ], 1),
    trees: [],
  },
  {
    id: 'spruce',
    trunkColor: 0x5a3d2a, canopyColor: 0x1e4426,
    trunkRB: 0.24, scale: [0.9, 1.2], sprH: 11.6,
    // Norway-spruce style: slim tall furrowed trunk with root flares and
    // whorls of dead lower twig stubs, under eight dense narrow tiers with
    // extra drooping side boughs in cool dark blue-green.
    trunk: (() => {
      const geos = [new THREE.CylinderGeometry(0.085, 0.26, 6.2, 8, 1, false).translate(0, 3.1, 0)];
      geos.push(...treeRoots(5, 0.50, 0.100, 5, 0.15, 0.14));
      for (let k = 0; k < 5; k++) {
        const a = k * 2.20 + 0.8, y = 1.42 + k * 0.32, reach = 0.42 + 0.13 * Math.sin(k * 2.1);
        geos.push(treeLimb(Math.cos(a) * 0.08, y, -Math.sin(a) * 0.08, Math.cos(a) * reach, y + 0.02, -Math.sin(a) * reach, 0.018, 0.045, 5, 1, true));
      }
      return mergeParts(geos);
    })(),
    canopy: (() => {
      const geos = [];
      const tiers = [[2.05, 2.20, 3.75, 7], [1.78, 2.05, 5.05, 7], [1.50, 1.95, 6.30, 7], [1.20, 1.85, 7.50, 7], [0.92, 1.72, 8.65, 7], [0.65, 1.58, 9.75, 7], [0.42, 1.42, 10.70, 6], [0.24, 1.10, 11.35, 6]];
      for (let ti = 0; ti < tiers.length; ti++) {
        const [r, h, y, sides] = tiers[ti];
        geos.push(new THREE.ConeGeometry(r, h, sides, 1, false).translate(0, y, 0));
        if (ti < 6) {
          for (let k = 0; k < 4; k++) {
            const a = k * Math.PI / 2 + ti * 0.53 + 0.4, br = r * 0.52, bh = h * 0.88;
            const g = new THREE.ConeGeometry(br, bh, 6, 1, false);
            g.rotateZ(-0.30); g.rotateY(a);
            g.translate(Math.cos(a) * r * 0.48, y - h * 0.02, -Math.sin(a) * r * 0.48);
            geos.push(g);
          }
        }
      }
      return mergeParts(geos);
    })(),
    trees: [],
  },
];

// Auto-fit each species' billboard frame around the richer geometry so no
// bough, branch or root gets clipped by the baked sprite.
for (const S of SPECIES) {
  S.trunk.computeBoundingBox(); S.canopy.computeBoundingBox();
  const tb = S.trunk.boundingBox, cb = S.canopy.boundingBox;
  const top = Math.max(tb.max.y, cb.max.y);
  const halfW = Math.max(Math.abs(tb.min.x), Math.abs(tb.max.x), Math.abs(cb.min.x), Math.abs(cb.max.x));
  S.modelTop = top;
  S.sprW = halfW * 2 + 0.30;
  S.sprH = top + 0.18;
  S.triangles = {
    trunk: (S.trunk.index ? S.trunk.index.count : S.trunk.attributes.position.count) / 3,
    canopy: (S.canopy.index ? S.canopy.index.count : S.canopy.attributes.position.count) / 3,
  };
}

// Forest patchiness: the spawn mask is a smooth Perlin value itself, ramped
// across its full observed range so it doubles as a per-location probability
// of placing a tree. Smooth 2D noise rolls off and into thickets gradually,
// so density fades over hundreds of metres instead of snapping from maximum
// to zero at a mask boundary the way a narrow threshold window would.
function maskFieldT(x, z) { return fbm(noiseT, x * 0.0025 + 17, z * 0.0025 - 5, 3); }
function maskFieldU(x, z) { return fbm(noiseU, x * 0.0038 - 9, z * 0.0038 + 23, 2); }

// Same idea for boulders: a slower field picks out boulder-strewn ground,
// ramped across its full range so zones have soft edges.
function boulderField(x, z) { return fbm(noiseR, x * 0.0009 + 55, z * 0.0009 - 40, 3); }

// Deadwood follows the canopy, so its own slow field only adds patchiness on
// top of the forest mask; ramped like the others for soft edges.
function woodField(x, z) { return fbm(noiseL, x * 0.0016 + 71, z * 0.0016 - 33, 3); }

// Birches favour the open ground beside the forest patches; maples their own
// slower grove field that can take root in either. Ramped like the others.
function birchField(x, z) { return fbm(noiseBirch, x * 0.0021 + 41, z * 0.0021 - 17, 3); }
function mapleField(x, z) { return fbm(noiseMaple, x * 0.0017 - 63, z * 0.0017 + 29, 2); }

// Coarse lookup grids for height, slope and forest mask so the placement
// loop below never calls heightAt per candidate: PG x PG bilinear samples
// cover the whole island at ~57 m spacing.
const PG = 128;
const PR = ISLAND_RADIUS + 250;
const pcell = (2 * PR) / PG;
const pstride = PG + 1;
const pH = new Float32Array(pstride * pstride);
const pSlope = new Float32Array(pstride * pstride);
const pMask = new Float32Array(pstride * pstride);
const pZone = new Float32Array(pstride * pstride);
const pWood = new Float32Array(pstride * pstride);
const pBirch = new Float32Array(pstride * pstride);
const pMaple = new Float32Array(pstride * pstride);
const f3 = new Float32Array(pstride * pstride);
const fR = new Float32Array(pstride * pstride);
const fW = new Float32Array(pstride * pstride);
const fB = new Float32Array(pstride * pstride);
const fM = new Float32Array(pstride * pstride);
let maskLo = 0, maskHi = 1, zoneLo = 0, zoneHi = 1, woodLo = 0, woodHi = 1;
let birchLo = 0, birchHi = 1, mapleLo = 0, mapleHi = 1;
{
  let vLo = Infinity, vHi = -Infinity, rLo = Infinity, rHi = -Infinity, wLo = Infinity, wHi = -Infinity;
  let bLo = Infinity, bHi = -Infinity, mLo = Infinity, mHi = -Infinity;
  for (let j = 0; j <= PG; j++) {
    for (let i = 0; i <= PG; i++) {
      const x = -PR + i * pcell, z = -PR + j * pcell;
      const k = j * pstride + i;
      f3[k] = maskFieldT(x, z) * 0.65 + maskFieldU(x, z) * 0.35;
      fR[k] = boulderField(x, z);
      fW[k] = woodField(x, z);
      fB[k] = birchField(x, z);
      fM[k] = mapleField(x, z);
      pH[k] = heightAt(x, z);
      const e = 8;
      const dhx = (heightAt(x + e, z) - heightAt(x - e, z)) / (2 * e);
      const dhz = (heightAt(x, z + e) - heightAt(x, z - e)) / (2 * e);
      pSlope[k] = Math.hypot(dhx, dhz);
      if (f3[k] < vLo) vLo = f3[k];
      if (f3[k] > vHi) vHi = f3[k];
      if (fR[k] < rLo) rLo = fR[k];
      if (fR[k] > rHi) rHi = fR[k];
      if (fW[k] < wLo) wLo = fW[k];
      if (fW[k] > wHi) wHi = fW[k];
      if (fB[k] < bLo) bLo = fB[k];
      if (fB[k] > bHi) bHi = fB[k];
      if (fM[k] < mLo) mLo = fM[k];
      if (fM[k] > mHi) mHi = fM[k];
    }
  }
  // Ramp each field across its own full range: the value at a location
  // becomes the fraction of trees (or boulders) that ground carries there.
  for (let k = 0; k < pstride * pstride; k++) {
    pMask[k] = smoothstep(vLo, vHi, f3[k]);
    pZone[k] = smoothstep(rLo, rHi, fR[k]);
    pWood[k] = smoothstep(wLo, wHi, fW[k]);
    pBirch[k] = smoothstep(bLo, bHi, fB[k]);
    pMaple[k] = smoothstep(mLo, mHi, fM[k]);
  }
  maskLo = vLo; maskHi = vHi; zoneLo = rLo; zoneHi = rHi;
  woodLo = wLo; woodHi = wHi;
  birchLo = bLo; birchHi = bHi; mapleLo = mLo; mapleHi = mHi;
}

function gridAt(g, x, z) {
  const gx = THREE.MathUtils.clamp((x + PR) / pcell, 0, PG);
  const gz = THREE.MathUtils.clamp((z + PR) / pcell, 0, PG);
  const ix = Math.min(Math.floor(gx), PG - 1);
  const iz = Math.min(Math.floor(gz), PG - 1);
  const fx = gx - ix, fz = gz - iz;
  const a = g[iz * pstride + ix], b = g[iz * pstride + ix + 1];
  const c = g[(iz + 1) * pstride + ix], d = g[(iz + 1) * pstride + ix + 1];
  return (a * (1 - fx) + b * fx) * (1 - fz) + (c * (1 - fx) + d * fx) * fz;
}

// 0 outside the grass band or on rock/snow slopes, 1 in full grass, with
// soft falloffs so the forest thins at band edges instead of stopping dead.
function treeEligibility(x, z) {
  const h = gridAt(pH, x, z);
  const slope = gridAt(pSlope, x, z);
  return smoothstep(SAND_TOP - 14, SAND_TOP + 6, h)
       * (1 - smoothstep(ROCK_SLOPE_LO, ROCK_SLOPE_HI, slope))
       * (1 - smoothstep(SNOW_LINE - 20, SNOW_LINE + 20, h));
}

// Boulders may sit on grass and moderate slopes alike (they are stones, not
// turf), but not on the beach or in the deepest snowfields.
function boulderEligibility(x, z) {
  const h = gridAt(pH, x, z);
  const slope = gridAt(pSlope, x, z);
  return smoothstep(SAND_TOP - 10, SAND_TOP + 10, h)
       * (1 - smoothstep(0.5, 0.9, slope))
       * (1 - smoothstep(SNOW_LINE - 60, SNOW_LINE, h));
}

// Static collider records for everything the player must not walk through:
// t 0 = vertical trunk cylinder, t 2 = fallen log (flat footprint polygon
// plus axis tilt and seat height for the step-over gate), t 3 = boulder
// (horizontal cross-sections at a series of world heights), t 4 = oriented
// box (cabin walls, fireplace mass, table).
const colliders = [];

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
        mesh: null, canopyMesh: null, inst: 0, bbMesh: null,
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
    S.trunkMesh = new THREE.InstancedMesh(S.trunk, S.trunkMat, list.length);
    S.canopyMesh = new THREE.InstancedMesh(S.canopy, S.canopyMat, list.length);
    S.trunkMesh.name = 'tree_' + S.id + '_trunk_3d';
    S.canopyMesh.name = 'tree_' + S.id + '_canopy_3d';
    for (let i = 0; i < list.length; i++) {
      S.trunkMesh.setMatrixAt(i, list[i]);
      S.canopyMesh.setMatrixAt(i, list[i]);
    }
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
  }

  // ---------------- Tree billboards (distance LOD) ----------------
  // Past BILLBOARD_DIST the camera swaps each tree's 3D geometry for a flat,
  // camera-facing sprite. The sprite is not an approximation: the real tree
  // model is rendered once into a render target with the same lights and
  // materials, so the silhouette, shading and fog match the 3D mesh as
  // closely as a flat image can. The swap happens entirely on the GPU â€”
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

    const billboardMesh = new THREE.InstancedMesh(bbGeo, bbMat, S.trees.length);
    {
      const p = new THREE.Vector3();
      const s = new THREE.Vector3();
      const noRot = new THREE.Quaternion(); // identity: billboards never tilt
      const m4 = new THREE.Matrix4();
      for (let i = 0; i < S.trees.length; i++) {
        S.trees[i].matrix0.decompose(p, q, s);
        billboardMesh.setMatrixAt(i, m4.compose(p, noRot, s));
      }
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
const FOLIAGE_TYPES = ['bush', 'fern', 'tall_grass'];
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
    g.computeVertexNormals();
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
      const scale = 0.82 + rng() * 0.45;
      const yy = sampleTerrain(px, pz) - 0.015;
      const yaw = rng() * Math.PI * 2;
      eul.set(0, yaw, 0);
      m4.compose(pv.set(px, yy, pz), q.setFromEuler(eul), sv.set(scale, scale, scale));
      perVariant[defIdx].push(m4.clone());
      foliageEntries.push({ type: FOLIAGE_DEFS[defIdx].type, variant, x: px, y: yy, z: pz, scale, yaw });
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
  const bakeFoliageSprite = (geo, color, side, sprH, frameW) => {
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
    const texture = bakeFoliageSprite(geo, def.color, side, sprH, frameW);

    const mat = new THREE.MeshStandardMaterial({ color: def.color, roughness: 1, metalness: 0, side });
    capFog(mat);
    const detail = new THREE.InstancedMesh(geo, mat, list.length);
    for (let k = 0; k < list.length; k++) detail.setMatrixAt(k, list[k]);
    detail.instanceMatrix.needsUpdate = true;
    detail.frustumCulled = false;
    detail.name = 'foliage_' + def.type + '_v' + def.variant + '_3d';
    patchFoliageProject(mat, collapse3D);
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

    foliageVariants.push({
      type: def.type, variant: def.variant, name: def.name, color: def.color, count: list.length,
      detailMesh: detail, billboardMesh: billboards, geometry: geo, material: mat, billboardMaterial: bbMat,
      spriteWidth: Math.max(32, Math.min(512, Math.round(128 * frameW / sprH))), spriteHeight: 128, frameW, frameH: sprH, triangles: geo.index ? geo.index.count / 3 : geo.attributes.position.count / 3,
    });
  }
}

const foliageAPI = {
  lodDistance: BILLBOARD_DIST,
  treeLodDistance: BILLBOARD_DIST,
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
      shaderPatched: typeof v.material.onBeforeCompile === 'function' && typeof v.billboardMaterial.onBeforeCompile === 'function',
      spriteWidth: v.spriteWidth, spriteHeight: v.spriteHeight,
    }));
  },
  get countsByType() { return FOLIAGE_TYPES.reduce((a, t) => (a[t] = foliageEntries.filter((e) => e.type === t).length, a), {}); },
  get countsByVariant() { return foliageVariants.map((v) => ({ type: v.type, variant: v.variant, count: v.count })); },
};

// ---------------- Short grass carpet (transient, player-local) ----------------
// A dense carpet of tiny grass tufts that only exists in a radius around the
// player. It is not stored in the world/save data: tufts are derived on the
// fly from deterministic world-space hashes in the local ring, written into
// one reusable InstancedMesh, and discarded again as the player walks away.
// A vertex shader supplies the gentle wind sway; distance fade uses a
// smoothstep plus ordered dithering so the outer cutoff is a soft dissolve,
// never a hard circular boundary, and geometry past fadeEnd is discarded.
const SHORT_GRASS = {
  capacity: 42000,      // reusable instance slots (nothing is saved to the map)
  spacing: 0.32,        // metres between potential tuft sites
  accept: 0.68,         // fraction of lattice sites that grow a tuft
  fadeStart: 23.0,      // metres from player where the soft distance fade begins
  fadeEnd: 34.0,        // metres: at/after this the shader discards every fragment
  regenStep: 1.5,       // rebuild the local instance list after moving this far
  padding: 2.2,         // extra rebuilt ring beyond fadeEnd to cover between rebuilds
  tuftHeight: 0.30,     // model height used by the wind bend normalisation
  windAmp: 0.058,       // metres of tip sway at full strength
  windSpeed: 1.9,       // base phase speed
};
const shortGrassUniforms = {
  uGrassTime: { value: 0 },
  uGrassCenter: { value: new THREE.Vector3() },
  uGrassFadeStart: { value: SHORT_GRASS.fadeStart },
  uGrassFadeEnd: { value: SHORT_GRASS.fadeEnd },
  uGrassWind: { value: SHORT_GRASS.windAmp },
};
const shortGrass = { mesh: null, regenCenter: new THREE.Vector2(1e9, 1e9), regenCount: 0, lastRebuildMs: 0, lastCandidateCount: 0, lastTintSeed: 0 };

// One tuft: 8 short tapered blades with a 3-segment gentle outward arc and a
// per-vertex colour gradient (dark rooted bases -> sunlit yellow-green tips).
const shortGrassGeometry = (() => {
  const pos = [], col = [], nrm = [];
  const rng = mulberry32(0x52107a55);
  const blades = 8, segs = 3;
  const dark = [0.145, 0.27, 0.078], light = [0.43, 0.65, 0.225];
  for (let b = 0; b < blades; b++) {
    const ang = (b / blades) * Math.PI * 2 + (rng() - 0.5) * 0.9;
    const rad = 0.035 + rng() * 0.115;
    const bx = Math.cos(ang) * rad, bz = Math.sin(ang) * rad;
    const h = 0.15 + rng() * 0.14;
    const bend = 0.035 + rng() * 0.09;
    const dirx = Math.cos(ang), dirz = Math.sin(ang);
    // Tangent of the blade ribbon, plus a little twist around the centreline.
    const tw = (rng() - 0.5) * 0.9;
    const sx = Math.cos(ang + Math.PI / 2 + tw), sz = Math.sin(ang + Math.PI / 2 + tw);
    const wBase = 0.022 + rng() * 0.017;
    const P = (t) => [bx + dirx * bend * t * t, h * t, bz + dirz * bend * t * t];
    const C = (t) => [dark[0] + (light[0] - dark[0]) * t, dark[1] + (light[1] - dark[1]) * t, dark[2] + (light[2] - dark[2]) * t];
    const N = (() => { const nx = dirx * 0.22, ny = 0.95, nz = dirz * 0.22, l = Math.hypot(nx, ny, nz); return [nx / l, ny / l, nz / l]; })();
    for (let s = 0; s < segs; s++) {
      const t0 = s / segs, t1 = (s + 1) / segs;
      const p0 = P(t0), p1 = P(t1), c0 = C(t0), c1 = C(t1);
      const w0 = wBase * Math.pow(1 - t0, 0.75) + 0.0012, w1 = wBase * Math.pow(1 - t1, 0.75) + 0.0012;
      const a = [p0[0] - sx * w0, p0[1], p0[2] - sz * w0];
      const bb = [p0[0] + sx * w0, p0[1], p0[2] + sz * w0];
      const c = [p1[0] - sx * w1, p1[1], p1[2] - sz * w1];
      const d = [p1[0] + sx * w1, p1[1], p1[2] + sz * w1];
      for (const [v, cc] of [[a, c0], [bb, c0], [c, c1], [bb, c0], [d, c1], [c, c1]]) { pos.push(v[0], v[1], v[2]); col.push(cc[0], cc[1], cc[2]); nrm.push(N[0], N[1], N[2]); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  return g;
})();
const shortGrassMat = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, side: THREE.DoubleSide });
capFog(shortGrassMat);
shortGrassMat.onBeforeCompile = (shader) => {
  Object.assign(shader.uniforms, shortGrassUniforms);
  shader.vertexShader = shader.vertexShader.replace('#include <common>', `#include <common>
uniform float uGrassTime;
uniform vec3 uGrassCenter;
uniform float uGrassFadeStart;
uniform float uGrassFadeEnd;
uniform float uGrassWind;
varying float vGrassFade;`);
  shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `
vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  vec4 sgInst = instanceMatrix * mvPosition;
  vec3 sgOrigin = ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
#else
  vec4 sgInst = mvPosition;
  vec3 sgOrigin = ( modelMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
#endif
vec4 sgWorld = modelMatrix * sgInst;
float sgDist = distance( sgOrigin.xz, uGrassCenter.xz );
vGrassFade = 1.0 - smoothstep( uGrassFadeStart, uGrassFadeEnd, sgDist );
// Soft breeze: layered travelling waves bend each blade more toward its tip.
float sgHt = clamp( position.y / ${SHORT_GRASS.tuftHeight.toFixed(3)}, 0.0, 1.5 );
float sgPhase = sgWorld.x * 0.41 + sgWorld.z * 0.33;
float sgWave = sin( sgPhase + uGrassTime * 1.9 ) * 0.62
             + sin( sgPhase * 2.31 + uGrassTime * 3.1 ) * 0.24
             + sin( sgPhase * 0.57 - uGrassTime * 1.2 ) * 0.34;
float sgBend = sgHt * sgHt * uGrassWind * ( 0.48 + sgWave );
sgWorld.x += sgBend;
sgWorld.z += sgBend * 0.52;
mvPosition = viewMatrix * sgWorld;
gl_Position = projectionMatrix * mvPosition;
`);
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `#include <common>
varying float vGrassFade;`);
  shader.fragmentShader = shader.fragmentShader.replace('#include <alphatest_fragment>', `#include <alphatest_fragment>
if ( vGrassFade < 0.999 ) {
  // Screen-space ordered dither dissolves density smoothly with distance.
  float sgDither = fract( sin( dot( floor( gl_FragCoord.xy ), vec2( 12.9898, 78.233 ) ) ) * 43758.5453 );
  if ( sgDither > vGrassFade ) discard;
}`);
};
shortGrassMat.customProgramCacheKey = () => 'short-grass-wind-fade-v1';
{
  shortGrass.mesh = new THREE.InstancedMesh(shortGrassGeometry, shortGrassMat, SHORT_GRASS.capacity);
  shortGrass.mesh.name = 'short_grass_instances';
  shortGrass.mesh.count = 0;
  shortGrass.mesh.frustumCulled = false; // instances surround the player; no saved bounds
  shortGrass.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  shortGrass.mesh.userData.shortGrass = true;
  scene.add(shortGrass.mesh);
}
function shortGrassHash(ix, iz, salt) {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iz | 0, 668265263) ^ Math.imul((salt | 0) + 1, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const _sgM = new THREE.Matrix4(), _sgQ = new THREE.Quaternion(), _sgP = new THREE.Vector3(), _sgS = new THREE.Vector3();
const _sgColor = new THREE.Color(), _sgYAxis = new THREE.Vector3(0, 1, 0);
function rebuildShortGrass(cx, cz) {
  const t0 = performance.now();
  const mesh = shortGrass.mesh, cap = SHORT_GRASS.capacity, step = SHORT_GRASS.spacing;
  const R = SHORT_GRASS.fadeEnd + SHORT_GRASS.padding, R2 = R * R;
  const cand = Math.ceil(R / step), cix = Math.floor(cx / step), ciz = Math.floor(cz / step);
  let n = 0, tried = 0;
  outer: for (let ix = cix - cand; ix <= cix + cand; ix++) {
    for (let iz = ciz - cand; iz <= ciz + cand; iz++) {
      tried++;
      if (shortGrassHash(ix, iz, 11) >= SHORT_GRASS.accept) continue;
      const jx = shortGrassHash(ix, iz, 23), jz = shortGrassHash(ix, iz, 37);
      const x = (ix + 0.12 + jx * 0.76) * step, z = (iz + 0.12 + jz * 0.76) * step;
      const dx = x - cx, dz = z - cz;
      if (dx * dx + dz * dz > R2) continue;
      if (!isGreenGround(x, z, 0.42)) continue;
      const h = sampleTerrain(x, z);
      // Do not poke through solid cabin / foundation / floor surfaces above terrain.
      if (groundAt(x, z) > h + 0.02) continue;
      if (n >= cap) break outer;
      const rot = shortGrassHash(ix, iz, 53) * Math.PI * 2;
      const s = 0.78 + shortGrassHash(ix, iz, 71) * 0.58;
      const sy = s * (0.82 + shortGrassHash(ix, iz, 83) * 0.47);
      _sgQ.setFromAxisAngle(_sgYAxis, rot);
      _sgP.set(x, h - 0.008, z); _sgS.set(s, sy, s);
      _sgM.compose(_sgP, _sgQ, _sgS);
      _sgM.toArray(mesh.instanceMatrix.array, n * 16);
      // Per-tuft tint multiplier (slight yellow-green to blue-green range).
      const tint = shortGrassHash(ix, iz, 97);
      _sgColor.setRGB(0.78 + tint * 0.30, 0.86 + tint * 0.22, 0.76 + (1 - tint) * 0.24);
      mesh.setColorAt(n, _sgColor);
      n++;
    }
  }
  mesh.count = n;
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  shortGrass.regenCenter.set(cx, cz);
  shortGrass.regenCount++;
  shortGrass.lastCandidateCount = tried;
  shortGrass.lastRebuildMs = performance.now() - t0;
}
function updateShortGrass(dt) {
  shortGrassUniforms.uGrassTime.value += dt;
  shortGrassUniforms.uGrassCenter.value.set(pos.x, pos.y, pos.z);
  const dx = pos.x - shortGrass.regenCenter.x, dz = pos.z - shortGrass.regenCenter.y;
  if (shortGrass.regenCount === 0 || dx * dx + dz * dz > SHORT_GRASS.regenStep * SHORT_GRASS.regenStep) rebuildShortGrass(pos.x, pos.z);
}
const shortGrassAPI = {
  get config() { return { ...SHORT_GRASS }; },
  get uniforms() { return { time: shortGrassUniforms.uGrassTime.value, center: shortGrassUniforms.uGrassCenter.value.toArray(), fadeStart: shortGrassUniforms.uGrassFadeStart.value, fadeEnd: shortGrassUniforms.uGrassFadeEnd.value, wind: shortGrassUniforms.uGrassWind.value }; },
  get totalInstances() { return shortGrass.mesh.count; },
  get maxInstances() { return SHORT_GRASS.capacity; },
  get visibleInstances() {
    let n = 0; const a = shortGrass.mesh.instanceMatrix.array, p = shortGrassUniforms.uGrassCenter.value, end2 = SHORT_GRASS.fadeEnd * SHORT_GRASS.fadeEnd;
    for (let i = 0; i < shortGrass.mesh.count; i++) { const dx = a[i * 16 + 12] - p.x, dz = a[i * 16 + 14] - p.z; if (dx * dx + dz * dz < end2) n++; }
    return n;
  },
  get regenCount() { return shortGrass.regenCount; },
  get regenCenter() { return shortGrass.regenCenter.toArray(); },
  get lastRebuildMs() { return shortGrass.lastRebuildMs; },
  get lastCandidateCount() { return shortGrass.lastCandidateCount; },
  get persistedOnMap() { return false; },
  get shaderPatched() { return typeof shortGrassMat.onBeforeCompile === 'function' && !!shortGrassMat.customProgramCacheKey; },
  get meshInScene() { return !!shortGrass.mesh.parent; },
  get meshName() { return shortGrass.mesh.name; },
  get fade() { const s = SHORT_GRASS; return { mode: 'smoothstep + screen-space ordered dither dissolve', formula: 'fade = 1 - smoothstep(fadeStart, fadeEnd, distance(player.xz, tuft.xz))', hardCutoffAtOrBeyond: 'fadeEnd', continuous: true, start: s.fadeStart, end: s.fadeEnd }; },
  get sway() { return { vertexShader: true, amplitudeMetres: SHORT_GRASS.windAmp, baseSpeed: SHORT_GRASS.windSpeed, formula: 'tip bend = (localY/tuftHeight)^2 * windAmp * (0.48 + layered travelling sine waves of world xz and uGrassTime)', uniform: 'uGrassTime' }; },
  // CPU mirror of the smooth fade curve for verification.
  fadeAt(distance) { const t = Math.min(1, Math.max(0, (distance - SHORT_GRASS.fadeStart) / (SHORT_GRASS.fadeEnd - SHORT_GRASS.fadeStart))); return 1 - t * t * (3 - 2 * t); },
  rebuildNow() { rebuildShortGrass(pos.x, pos.z); return shortGrass.mesh.count; },
};

// ---------------- Collision footprints ----------------
// Every collider is built from convex polygons in XZ (CCW), so what blocks is
// the shape the player sees rather than a circle or capsule that only roughly
// encloses it: one footprint for a fallen log, one cross-section per sampled
// world height for a boulder.
let boulderCount = 0;
let boulderPositions = [];

// Convex hull of a point cloud in XZ (Andrew's monotone chain), CCW.
function hullXZ(pts) {
  if (pts.length < 3) return [];
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [];
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], pts[i]) <= 0) upper.pop();
    upper.push(pts[i]);
  }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
  if (hull.length < 3) return [];
  // Guarantee CCW so the resolve code's outward normals hold.
  let area = 0;
  for (let i = 0; i < hull.length; i++) {
    const a = hull[i], b = hull[(i + 1) % hull.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  if (area < 0) hull.reverse();
  return hull;
}

// Flatten a geometry's world-space triangles for exact vertical surface
// queries (walking on rocks and fallen trunks). Positions are baked through
// the instance matrix, so each gameplay query is just a small triangle scan.
function worldTriangles(geo, mtx) {
  const pos = geo.attributes.position, index = geo.index, n = pos.count;
  const count = index ? index.count / 3 : Math.floor(n / 3);
  const out = new Float32Array(count * 9);
  const e = mtx.elements;
  let o = 0;
  for (let t = 0; t < count; t++) {
    for (let k = 0; k < 3; k++) {
      const vi = index ? index.getX(t * 3 + k) : t * 3 + k;
      const x = pos.getX(vi), y = pos.getY(vi), z = pos.getZ(vi);
      out[o++] = e[0] * x + e[4] * y + e[8] * z + e[12];
      out[o++] = e[1] * x + e[5] * y + e[9] * z + e[13];
      out[o++] = e[2] * x + e[6] * y + e[10] * z + e[14];
    }
  }
  return out;
}

// A boulder is not one footprint. Its silhouette shrinks and flares with
// height, and on a slope the part the player's body meets sits at a different
// world height on each side, so a single projection either blocks at the
// buried waist or lets the body sink into the visible bulge. Instead, store
// the rock's horizontal cross-section at a series of world heights and resolve
// at run time against only the cross-sections inside the player's 1.8 m body
// band. Heights are absolute, so this is exact across slopes and never goes
// below the feet into buried rock. Cross-sections only need to cover heights
// the player can stand or jump to near the rock, not the rock's full height.
const ROCK_LEVEL = 0.4;
function boulderLevels(geo, mtx, cx, cz) {
  const pos = geo.attributes.position;
  const index = geo.index;
  const n = pos.count;
  const e = mtx.elements;
  const wx = new Float32Array(n), wy = new Float32Array(n), wz = new Float32Array(n);
  let yMin = Infinity, yMax = -Infinity, rMax = 0;
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const X = e[0] * x + e[4] * y + e[8] * z + e[12];
    const Y = e[1] * x + e[5] * y + e[9] * z + e[13];
    const Z = e[2] * x + e[6] * y + e[10] * z + e[14];
    wx[i] = X; wy[i] = Y; wz[i] = Z;
    if (Y < yMin) yMin = Y;
    if (Y > yMax) yMax = Y;
    const r = Math.hypot(X - cx, Z - cz);
    if (r > rMax) rMax = r;
  }
  const triCount = index ? index.count / 3 : Math.floor(n / 3);
  const tris = new Float32Array(triCount * 9);
  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) {
      const vi = index ? index.getX(t * 3 + k) : t * 3 + k;
      const o = (t * 3 + k) * 3;
      tris[o] = wx[vi]; tris[o + 1] = wy[vi]; tris[o + 2] = wz[vi];
    }
  }

  // Terrain the player can occupy around the rock, plus the body height and
  // the jump apex; levels outside this band of world heights can never be hit.
  let gLo = Infinity, gHi = -Infinity;
  for (let ring = 0; ring <= 1; ring++) {
    const rad = ring ? rMax : rMax * 0.55;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const h = sampleTerrain(cx + Math.cos(a) * rad, cz + Math.sin(a) * rad);
      if (h < gLo) gLo = h;
      if (h > gHi) gHi = h;
    }
  }
  const yStart = Math.max(yMin, gLo - 0.6);
  const yStop = Math.min(yMax, gHi + PLAYER_HEIGHT + JUMP_HEIGHT + 0.5);
  if (!(yStop - yStart > 0.1)) return { levels: [], tris };
  const nL = Math.floor((yStop - yStart) / ROCK_LEVEL) + 1;
  const buckets = Array.from({ length: nL }, () => []);

  const V = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let t = 0; t < triCount; t++) {
    let lo = Infinity, hi = -Infinity;
    for (let k = 0; k < 3; k++) {
      const vi = index ? index.getX(t * 3 + k) : t * 3 + k;
      V[k][0] = wx[vi]; V[k][1] = wy[vi]; V[k][2] = wz[vi];
      if (V[k][1] < lo) lo = V[k][1];
      if (V[k][1] > hi) hi = V[k][1];
    }
    const s0 = Math.max(0, Math.ceil((lo - yStart) / ROCK_LEVEL));
    const s1 = Math.min(nL - 1, Math.floor((hi - yStart) / ROCK_LEVEL));
    for (let s = s0; s <= s1; s++) {
      const y = yStart + s * ROCK_LEVEL;
      const bucket = buckets[s];
      for (let e2 = 0; e2 < 3; e2++) {
        const p = V[e2], q = V[(e2 + 1) % 3];
        const dy = q[1] - p[1];
        if (dy === 0) continue;
        const u = (y - p[1]) / dy;
        if (u >= 0 && u <= 1) bucket.push([p[0] + (q[0] - p[0]) * u, p[2] + (q[2] - p[2]) * u]);
      }
    }
  }

  const levels = [];
  for (let s = 0; s < nL; s++) {
    const hull = hullXZ(buckets[s]);
    if (hull.length >= 3) levels.push({ y: yStart + s * ROCK_LEVEL, poly: hull });
  }
  return { levels, tris };
}

// Footprint of a fallen log: the horizontal projection of a tilted cylinder.
// That is a tapered rectangle with elliptical end caps, not a capsule â€” a
// capsule rounds the flat cut ends and blocks up to a full radius past them,
// which on a 36 m trunk with a 6 m girth is metres of invisible wall.
function logFootprint(cx, cz, hx, hz, slope, hl, r0, r1) {
  const k = Math.sqrt(1 + slope * slope);
  const hlx = hl / k;              // half-length of the centreline on the ground
  // The projected end cap protrudes by |slope| * radius / k along the axis
  // whichever way the trunk tilts, so take the magnitude.
  const a0 = Math.abs(r0 * slope / k);
  const a1 = Math.abs(r1 * slope / k);
  const nx = -hz, nz = hx;
  const pts = [];
  const push = (u, v) => pts.push([cx + hx * u + nx * v, cz + hz * u + nz * v]);
  for (let i = 0; i <= 4; i++) {   // thick end cap, -u side
    const phi = -Math.PI / 2 + (i / 4) * Math.PI;
    push(-hlx - a0 * Math.cos(phi), r0 * Math.sin(phi));
  }
  for (let i = 0; i <= 4; i++) {   // thin end cap, +u side
    const phi = Math.PI / 2 - (i / 4) * Math.PI;
    push(hlx + a1 * Math.cos(phi), r1 * Math.sin(phi));
  }
  return hullXZ(pts);
}

{
  // Position-hash so coincident vertices of a non-indexed polyhedron get the
  // same displacement; an RNG sequence per vertex would tear the mesh open.
  const rockGeos = [
    new THREE.IcosahedronGeometry(8.6, 1),   // ~40 m block after 2x scale
    new THREE.DodecahedronGeometry(4.6, 0), // ~19 m chunk after 2x scale
    new THREE.IcosahedronGeometry(1.9, 0),  // ~10 m stone after 2x scale
  ];
  const rockSizes = [40, 19, 10]; // nominal heights, used for burying bases
  const rockSeeds = [71, 82, 93];
  const vhash = (x, y, z, s) => {
    const h = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719 + s * 61.7) * 43758.5453;
    return h - Math.floor(h);
  };
  rockGeos.forEach((geo, i) => {
    const pos = geo.attributes.position;
    const stretch = [1.25, 1.0, 1.35][i];
    for (let v = 0; v < pos.count; v++) {
      const x = Math.round(pos.getX(v) * 1000) / 1000;
      const y = Math.round(pos.getY(v) * 1000) / 1000;
      const z = Math.round(pos.getZ(v) * 1000) / 1000;
      const dx = 1 + (vhash(x, y, z, rockSeeds[i]) - 0.5) * 0.44;
      const dy = 1 + (vhash(x + 0.5, y + 0.5, z + 0.5, rockSeeds[i]) - 0.5) * 0.44;
      const dz = 1 + (vhash(x - 0.5, y - 0.5, z - 0.5, rockSeeds[i]) - 0.5) * 0.44;
      pos.setXYZ(v, pos.getX(v) * dx, pos.getY(v) * dy * stretch, pos.getZ(v) * dz);
    }
    geo.computeVertexNormals(); // non-indexed polyhedra: face normals, faceted look
  });
  const rockMat = new THREE.MeshStandardMaterial({
    color: 0x777168, roughness: 1, metalness: 0, flatShading: true
  });
  capFog(rockMat);

  // Solve the lattice spacing so the expected count lands near 3x the old
  // one-per-50-trees rate: cells accept with probability zone*eligibility, so
  // count = area/s^2 times the mean of that product, giving s = sqrt(area*mean/target).
  const target = Math.max(1, Math.round(treeCount * 3 / 50));
  let sumZE = 0;
  const est = 96;
  const estStep = (2 * PR) / est;
  for (let x = -PR; x <= PR; x += estStep) {
    for (let z = -PR; z <= PR; z += estStep) {
      sumZE += gridAt(pZone, x, z) * boulderEligibility(x, z);
    }
  }
  const meanZE = sumZE / ((est + 1) * (est + 1));
  const bSpacing = Number.isFinite(meanZE) && meanZE > 1e-4
    ? Math.min(Math.max(Math.sqrt((2 * PR * (2 * PR)) * meanZE / target), 25), 500)
    : 200;
  treeDebug = { ...treeDebug, bSpacing, meanZE };

  const rockRng = mulberry32(5150);
  const perModel = [[], [], []];
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const eul = new THREE.Euler();
  const v3 = new THREE.Vector3();
  for (let x = -PR; x <= PR; x += bSpacing) {
    for (let z = -PR; z <= PR; z += bSpacing) {
      const px = x + (rockRng() - 0.5) * 0.8 * bSpacing;
      const pz = z + (rockRng() - 0.5) * 0.8 * bSpacing;
      if (cabinClears(px, pz)) continue; // keep the cabin's clearing open
      if (rockRng() >= gridAt(pZone, px, pz)) continue; // not bouldery ground
      const g = boulderEligibility(px, pz);
      if (rockRng() >= g) continue;
      const model = Math.floor(rockRng() * rockGeos.length);
      const sc = (0.85 + rockRng() * 0.3) * 2; // 2x larger per user request
      eul.set((rockRng() - 0.5) * 0.4, rockRng() * Math.PI * 2, (rockRng() - 0.5) * 0.4);
      m4.compose(
        v3.set(px, sampleTerrain(px, pz) - 0.12 * rockSizes[model] * sc, pz),
        q.setFromEuler(eul),
        v3.clone().set(sc, sc, sc)
      );
      perModel[model].push(m4.clone());
      boulderPositions.push({ x: px, y: sampleTerrain(px, pz), z: pz });
      // Only the part of the rock the player's body can actually meet
      // collides, so the footprint matches what they see at their own height.
      const rock = boulderLevels(rockGeos[model], m4, px, pz);
      if (rock.levels.length) colliders.push({ t: 3, x: px, z: pz, levels: rock.levels, tris: rock.tris });
    }
  }
  boulderCount = perModel[0].length + perModel[1].length + perModel[2].length;
  perModel.forEach((list, i) => {
    const mesh = new THREE.InstancedMesh(rockGeos[i], rockMat, list.length);
    list.forEach((mat, k) => mesh.setMatrixAt(k, mat));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    scene.add(mesh);
  });
}

// ---------------- Fallen wood ----------------
// Downed trunks and branches on the forest floor. Deadwood belongs under the
// canopy, so its density is the forest mask squared (thicket cores) times the
// slow wood-patch field, both ramped smoothly like the trees and boulders.
// Each piece rides a best-fit slope line through the ground and is seated
// near its own radius height; lumpy ground is rerolled, never buried.
// Branches are thinner, shorter and several times as many.
let logCount = 0, branchCount = 0;
let logPositions = [], branchPositions = [];
const woodDiag = [];
const LOG_HITS = 10; // axe swings needed to grind a fallen log away
let logMesh = null; // instanced trunk mesh, filled in when the logs are built
const logColliders = []; // instanceId -> collider record, for chop targeting
{
  // Tapered trunk and twig with irregular sides. Displacement hashes the
  // vertex position so duplicated cap vertices move identically and the
  // meshes stay watertight.
  const logGeo = new THREE.CylinderGeometry(0.34, 0.5, 1, 7, 3, false);
  const branchGeo = new THREE.CylinderGeometry(0.05, 0.15, 1, 5, 2, false);
  const wobble = (geo, seed, amp) => {
    const pos = geo.attributes.position;
    for (let v = 0; v < pos.count; v++) {
      const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
      const rx = Math.round(x * 1000) / 1000, ry = Math.round(y * 1000) / 1000, rz = Math.round(z * 1000) / 1000;
      const h1 = Math.sin(rx * 12.9898 + ry * 78.233 + rz * 37.719 + seed) * 43758.5453;
      const d = 1 + ((h1 - Math.floor(h1)) - 0.5) * amp;
      pos.setXYZ(v, x * d, y, z * d);
    }
    geo.computeVertexNormals();
    geo.userData.wobMax = 1 + amp / 2; // worst-case radial inflation of the wobble
  };
  wobble(logGeo, 7.3, 0.16);
  wobble(branchGeo, 4.1, 0.22);

  const logMat = new THREE.MeshStandardMaterial({ color: 0x8d7660, roughness: 1, metalness: 0, flatShading: true });
  const branchMat = new THREE.MeshStandardMaterial({ color: 0x6f5a44, roughness: 1, metalness: 0, flatShading: true });
  capFog(logMat);
  capFog(branchMat);

  // Where deadwood may lie: canopy core times patch field, then a
  // grass/slope gate so it never floats on the beach or in the snowfields.
  const woodDensity = (x, z) =>
    gridAt(pMask, x, z) * gridAt(pMask, x, z) * gridAt(pWood, x, z) * treeEligibility(x, z);

  const up = new THREE.Vector3(0, 1, 0);
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const axis = new THREE.Vector3();
  const place = new THREE.Vector3();
  const scale = new THREE.Vector3();

  // A cylinder rests ON the ground, so its centreline must sit at roughly
  // ground level plus its own radius â€” centering it on the mean height
  // buries half of every trunk. The trunk rides a least-squares slope line
  // through the terrain under it; candidates whose ground deviates too much
  // from that line (lumpy terrain, bench steps) are rerolled, so trunks only
  // ever lie on ground smooth enough for a straight cylinder to seat on.
  const scatter = (target, seed, lenRng, girthRng, geo, positions, tag) => {
    // Solve lattice spacing against the mean acceptance, same as boulders.
    const est = 96;
    const estStep = (2 * PR) / est;
    let sum = 0;
    for (let x = -PR; x <= PR; x += estStep) {
      for (let z = -PR; z <= PR; z += estStep) sum += woodDensity(x, z);
    }
    const mean = sum / ((est + 1) * (est + 1));
    const s = Number.isFinite(mean) && mean > 1e-4
      ? Math.min(Math.max(Math.sqrt((2 * PR * 2 * PR) * mean / target), 8), 400)
      : 200;
    woodDiag.push({ target, mean, s, pts: 0, sumD: 0, hits: 0 });
    const diag = woodDiag[woodDiag.length - 1];
    const rng = mulberry32(seed);
    const list = [];
    for (let x = -PR; x <= PR; x += s) {
      for (let z = -PR; z <= PR; z += s) {
        const px = x + (rng() - 0.5) * 0.8 * s;
        const pz = z + (rng() - 0.5) * 0.8 * s;
        if (cabinClears(px, pz)) continue; // keep the cabin's clearing open
        diag.pts++;
        const d = woodDensity(px, pz);
        diag.sumD += d;
        if (rng() >= d) continue;
        diag.hits++;
        const len = lenRng(rng);
        const girth = girthRng(rng);
        // Tapered end radii of the real geometry, inflated by the max wobble
        // so the footprint covers the bulges of the displaced silhouette.
        const wob = geo.userData.wobMax;
        const r0 = geo.parameters.radiusBottom * girth * wob; // thick end (u = -hl)
        const r1 = geo.parameters.radiusTop * girth * wob;    // thin end  (u = +hl)
        const rMid = (r0 + r1) / 2;
        const nS = 13;
        let placed = false;
        for (let attempt = 0; attempt < 6 && !placed; attempt++) {
          const yaw = rng() * Math.PI * 2;
          const hx = Math.cos(yaw), hz = Math.sin(yaw);
          const hs = [];
          for (let i = 0; i < nS; i++) {
            const t = (i / (nS - 1) - 0.5) * len;
            hs.push(sampleTerrain(px + t * hx, pz + t * hz));
          }
          // Least-squares slope and residual about the fit line
          let st = 0, sy = 0, stt = 0, sty = 0;
          for (let i = 0; i < nS; i++) {
            const t = (i / (nS - 1) - 0.5) * len;
            st += t; sy += hs[i]; stt += t * t; sty += t * hs[i];
          }
          const slope = (nS * sty - st * sy) / (nS * stt - st * st);
          const mid = sy / nS;
          let resid = 0;
          for (let i = 0; i < nS; i++) {
            const t = (i / (nS - 1) - 0.5) * len;
            resid = Math.max(resid, Math.abs(hs[i] - (mid + slope * t)));
          }
          // Steep ground passes the residual gate (it is locally linear),
          // but a trunk on a steep slope tips near-vertical and stabs into
          // the hillside, so reject anything steeper than ~25 degrees.
          if (Math.abs(slope) > 0.45 || resid > 0.5 * rMid) continue;
          // A trunk lying along a contour on a hillside gets buried up its
          // whole flank: gate the grade perpendicular to the log, too.
          const nx = -hz, nz = hx;
          const gPerp = Math.abs(
            sampleTerrain(px + nx * rMid, pz + nz * rMid) -
            sampleTerrain(px - nx * rMid, pz - nz * rMid)
          ) / (2 * rMid);
          if (gPerp > 0.5) continue;
          // Sit the cylinder near its contact height: centre at the fit line
          // plus 0.75 radii, so the crest stays seated and the low end can
          // only ever hover a fraction of a radius off the ground.
          const seat = mid + 0.75 * rMid;
          axis.set(len * hx, slope * len, len * hz);
          q.setFromUnitVectors(up, axis.normalize());
          m4.compose(place.set(px, seat, pz), q, scale.set(girth, len, girth));
          list.push(m4.clone());
          const surfaceTris = tag === 'log' ? worldTriangles(geo, m4) : null;
          positions.push({ x: px, y: seat, z: pz, len, girth });
          const hl = len / 2;
          colliders.push({
            t: 2, x: px, z: pz, hx, hz, hl, hlx: hl / Math.sqrt(1 + slope * slope),
            r0, r1, slope, seat,
            poly: logFootprint(px, pz, hx, hz, slope, hl, r0, r1),
            tris: surfaceTris,
            tag, idx: list.length - 1, alive: true,
            health: tag === 'log' ? LOG_HITS : 0, decals: [], m: m4.clone(),
          });
          placed = true;
        }
      }
    }
    return list;
  };

  const logs = scatter(
    Math.max(1, Math.round(treeCount / 40)), 7171,
    (rng) => 12 + rng() * 24,      // 12-36 m trunks
    (rng) => 3.6 + rng() * 2.4,    // 2.4-6 m across, giant fallen trunks
    logGeo, logPositions, 'log'
  );
  const branches = scatter(
    Math.max(1, Math.round(logs.length * 2.5)), 9393,
    (rng) => 4.5 + rng() * 7.5,    // 4.5-12 m boughs
    (rng) => 1.5 + rng() * 1.5,
    branchGeo, branchPositions, 'branch'
  );

  logCount = logs.length;
  branchCount = branches.length;
  const meshes = [[logGeo, logMat, logs, 'log'], [branchGeo, branchMat, branches, 'branch']];
  meshes.forEach(([geo, mat, list, tag]) => {
    const mesh = new THREE.InstancedMesh(geo, mat, list.length);
    list.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = false;
    scene.add(mesh);
    if (tag === 'log') logMesh = mesh;
  });
  // Choppable logs: link every instance to its collider record so chopHit()
  // can find the trunk a ray struck, and startLogDecay() can grind it away.
  for (const c of colliders) {
    if (c.tag === 'log') logColliders[c.idx] = c;
  }
  for (let i = 0; i < logColliders.length; i++) if (logColliders[i]) logColliders[i].netIndex = i;
}

// ---------------- Collision ----------------
// One flat grid bucketing every collider record. Cell size is larger than the
// biggest collider (a boulder spans ~40 m of ground but its pushout ring is
// under 25 m), so a 3x3 cell query around the player always sees every object
// that can touch them, and dense forests cost a handful of checks per frame.
const CELL = 32;
const COFF = WORLD_SIZE / 2 + 400;
const GW = Math.ceil((2 * COFF) / CELL) + 1;
const cells = new Array(GW * GW).fill(null);
for (const c of colliders) {
  const k = Math.floor((c.z + COFF) / CELL) * GW + Math.floor((c.x + COFF) / CELL);
  (cells[k] || (cells[k] = [])).push(c);
}

function nearbyColliders(x, z) {
  const cx = Math.floor((x + COFF) / CELL);
  const cz = Math.floor((z + COFF) / CELL);
  const out = [];
  for (let dz = -1; dz <= 1; dz++) {
    for (let dx = -1; dx <= 1; dx++) {
      const k = (cz + dz) * GW + cx + dx;
      if (k >= 0 && k < cells.length && cells[k]) out.push(...cells[k]);
    }
  }
  return out;
}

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

// ---------------- Player ----------------
const pos = new THREE.Vector3();
const vel = new THREE.Vector3();
let yaw = 0, pitch = 0, headYaw = 0;
let onGround = false;
// Set by updatePlayer every frame; the viewmodel uses this for its locomotion
// sway so it always matches the movement rules actually in force (including
// later speed changes) instead of re-deriving sprint state from raw keys.
let playerSprinting = false;
// Seconds of jump cooldown left after landing from a jump or a fall.
let landPause = 0;
// ---- Player vitals ----
// Health is live gameplay state: damagePlayer() lowers it, the HUD reflects the
// change immediately, and reaching zero enters the death/respawn flow. Hunger
// and water are deliberately fixed at 100 for now (no decay or consumable
// mechanic controls either one yet).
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
// body's facing direction, up to Â±150Â° in yaw.
let altHeld = false;
const HEAD_TURN_LIMIT = (Math.PI * 150) / 180;
// Releasing Alt eases the head back to the direction the body faced before the
// key went down (the body yaw never changes while Alt is held, so that is the
// target) over ALT_SNAP_TIME seconds â€” a quick return, not an instant snap.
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
  yaw = Math.atan2(sx - cabin.x, sz - cabin.z); // start facing the cabin
  headYaw = yaw;
}

const isAlt = (code) => code === 'AltLeft' || code === 'AltRight';
document.addEventListener('keydown', (e) => {
  if (playerDead || optionsOpen || furnaceOpen || furnaceRadialOpen || backpackOpen || chatOpen) return; // dialogs/death own the keyboard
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
      !optionsOpen && !invOpen && !furnaceOpen && !furnaceRadialOpen && !backpackOpen && !BUILD.radialOpen && !chatOpen) {
    if (BUILD.mode === 'build') exitBuildMode(); // a browser-consumed Esc leaves build mode too
    openOptions();
  }
});
// Pointer position in client coordinates. During the building radial this is
// a virtual cursor driven by pointer-lock relative motion (see below).
const mouse = { x: window.innerWidth / 2, y: window.innerHeight / 2 };
document.addEventListener('mousemove', (e) => {
  if (BUILD.radialOpen) {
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
  if (altHeld) {
    // Head turns freely while the body keeps its facing direction.
    // Clamp the offset after adding this event's delta, without reducing the
    // result modulo 2Ï€ first: a fast flick past the boundary must saturate
    // there, not wrap a full turn back to the inside of the allowed arc.
    const turn = -e.movementX * 0.0022;
    const off = wrapPi(headYaw - yaw);
    headYaw = yaw + THREE.MathUtils.clamp(off + turn, -HEAD_TURN_LIMIT, HEAD_TURN_LIMIT);
  } else {
    yaw -= e.movementX * 0.0022;
    headYaw = yaw;
    altSnapT = 0; // mouse look cancels any in-flight snap-back tween
  }
  pitch -= e.movementY * 0.0022;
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
    vel.set(0, 0, 0);
    playerSprinting = false;
    if (onGround) landPause = 0;
    camera.position.set(pos.x, pos.y + EYE_HEIGHT, pos.z);
    camera.rotation.set(pitch, headYaw, 0);
    return;
  }
  if (landPause > 0) landPause = Math.max(0, landPause - dt);
  let fwd = 0, strafe = 0;
  if (!invOpen && !furnaceOpen && !furnaceRadialOpen && !backpackOpen && !chatOpen) {
    if (keys['KeyW']) fwd += 1;
    if (keys['KeyS']) fwd -= 1;
    if (keys['KeyD']) strafe += 1;
    if (keys['KeyA']) strafe -= 1;
  }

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
  if (ladderRig) {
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
    camera.position.set(pos.x, pos.y + EYE_HEIGHT, pos.z);
    camera.rotation.set(pitch, headYaw, 0);
    return;
  }
  ladderLaunch = false; ladderJumpTicks = 0; // outside the zone, ordinary gravity/movement owns the exact exit velocity
  ladderJumpLatch = !!keys['Space']; // entering with Space already held must not auto-push

  // Sprinting only applies while moving straight forward; any strafe or
  // backward input drops to walk speed.
  const sprinting = (keys['ShiftLeft'] || keys['ShiftRight']) && fwd === 1 && strafe === 0;
  playerSprinting = !!sprinting;
  const speed = sprinting ? RUN_SPEED : WALK_SPEED;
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
  // Airborne movement is never restricted â€” a jump plus forward input is how
  // you clear anything steeper than the walkable limit.
  if (onGround) {
    // The climb limit is a terrain rule, and floor building pieces are flat
    // by construction. Sampling +-2 m around the feet would straddle a slab
    // edge onto terrain metres below â€” a fabricated cliff whose "uphill"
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

  if (keys['Space'] && onGround && landPause <= 0 && !invOpen) {
    vel.y = JUMP_VELOCITY;
    onGround = false;
  }

  if (!onGround) vel.y -= GRAVITY * dt;
  const oldFeetY = pos.y;
  pos.y += vel.y * dt;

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
    // while the surface stays within one step of the feet, follow it â€” down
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

  camera.position.set(pos.x, pos.y + EYE_HEIGHT, pos.z);
  camera.rotation.set(pitch, headYaw, 0);
}

// ---------------- Items & inventory ----------------
// A 6x5 grid of 30 slots. Row 5 (indices 24-29) is the hotbar: it stays
// visible at all times, while rows 1-4 (indices 0-23) only appear when the
// player opens the inventory with Tab. Opening the inventory drops pointer
// lock so the mouse cursor can drag slots; closing it re-locks.

const MAX_STACK = 1000; // maximum count of any stackable inventory item
const ITEMS = {
  axe: { name: 'Axe', stack: 1 },
  wood: { name: 'Wood', stack: MAX_STACK },
  build_plan: { name: 'Building Plan', stack: 1 },
  bow: { name: 'Bow', stack: 1 },
  arrow: { name: 'Arrow', stack: MAX_STACK },
  pickaxe: { name: 'Pickaxe', stack: 1 },
  door: { name: 'Door', stack: MAX_STACK, category: 'deployable' },
  ladder: { name: 'Ladder', stack: MAX_STACK, category: 'deployable' },
  furnace: { name: 'Furnace', stack: MAX_STACK, category: 'deployable' },
  stone: { name: 'Stone', stack: MAX_STACK },
  metal_ore: { name: 'Metal Ore', stack: MAX_STACK },
  high_quality_metal_ore: { name: 'High Quality Metal Ore', stack: MAX_STACK },
  sulfur_ore: { name: 'Sulfur Ore', stack: MAX_STACK },
  // Refined outputs produced only by the furnace.
  metal: { name: 'Metal', stack: MAX_STACK, refined: true },
  high_quality_metal: { name: 'High Quality Metal', stack: MAX_STACK, refined: true },
  sulfur: { name: 'Sulfur', stack: MAX_STACK, refined: true },
  charcoal: { name: 'Charcoal', stack: MAX_STACK, refined: true },
};

// The held axe, rebuilt from correct-axe.jpeg.  Proportions are in "head
// width" units (W = 1) with the origin at the centre of the head's bounding
// box, blade to -X, poll to +X; the reference is 2926x1408 at FOV 72.
// The head is two thicknesses: a thin blade (0.06 W) and the chunky poll
// block (0.26 W) -- which is why the reference shows the poll's lit top face
// and a dark poll side, but not a thick outline around the cutting edge.
// Facets are coloured directly (warm grey steel, pale grind band, dark poll,
// orange-brown haft) instead of relying on the sun, which at some times of
// day leaves the old lit materials almost black.
const AXE_TOP = [[-0.468, 0.259], [-0.136, 0.287], [0.168, 0.416], [0.424, 0.420], [0.491, 0.382]];
const AXE_BOTTOM = [[-0.421, -0.469], [-0.231, -0.320], [-0.079, -0.183], [-0.023, -0.130], [0.168, -0.164], [0.491, -0.087]];
const AXE_PROFILE = [
  [-0.468, 0.259], [-0.497, 0.135], [-0.500, 0.021], [-0.482, -0.130], [-0.459, -0.264], [-0.421, -0.469],
  [-0.231, -0.320], [-0.079, -0.183], [-0.023, -0.130], [0.168, -0.164], [0.491, -0.087],
  [0.491, 0.382], [0.424, 0.420], [0.168, 0.416], [-0.136, 0.287],
];
// the thick poll block: the same outline cut at x = 0.20
const AXE_POLL = [[0.20, -0.160], [0.491, -0.087], [0.491, 0.382], [0.424, 0.420], [0.20, 0.417]];
const AXE_POLL_CUT = 0.20;

function axeEdgeY(list, x) {
  for (let i = 0; i < list.length - 1; i++) {
    const [x0, y0] = list[i];
    const [x1, y1] = list[i + 1];
    if ((x >= x0 && x <= x1) || (x <= x0 && x >= x1)) return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
  }
  return list[list.length - 1][1];
}

function axeSrgb(r, g, b) {
  // sRGB 0..255 -> linear working space (the renderer outputs sRGB)
  return new THREE.Color().setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace);
}

function axePaintFlat(geo, pick) {
  // Colour every triangle flat according to its outward normal and centroid.
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.computeVertexNormals();
  const pos = g.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), mid = new THREE.Vector3();
  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
    n.crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize();
    mid.copy(a).add(b).add(c).multiplyScalar(1 / 3);
    const col = axeSrgb(...pick(n, mid));
    for (let k = 0; k < 3; k++) { colors[(i + k) * 3] = col.r; colors[(i + k) * 3 + 1] = col.g; colors[(i + k) * 3 + 2] = col.b; }
  }
  g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return g;
}

function axePolygonGeo(points) {
  const s = new THREE.Shape();
  s.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) s.lineTo(points[i][0], points[i][1]);
  s.closePath();
  return new THREE.ShapeGeometry(s);
}

function buildAxeMesh(scale = 1) {
  const g = new THREE.Group();
  const S = scale;
  const hg = new THREE.Group();
  g.add(hg);
  hg.scale.set(0.858, 1.037, 1); // match the reference silhouette on screen
  const add = (mesh, order, parent) => { mesh.userData.vmOrder = order; (parent || g).add(mesh); return mesh; };
  const basic = (opts) => { const m = new THREE.MeshBasicMaterial(opts); capFog(m); return m; };

  // ---- thin blade: the extruded silhouette (thickness TB along Z) ----------
  const TB = 0.06, TP = 0.26;
  const extrude = (pts, depth) => {
    const s = new THREE.Shape();
    pts.forEach(([x, y], i) => { if (i === 0) s.moveTo(x * S, y * S); else s.lineTo(x * S, y * S); });
    s.closePath();
    const geo = new THREE.ExtrudeGeometry(s, { depth: depth * S, bevelEnabled: false });
    geo.translate(0, 0, -depth * S / 2);
    return geo;
  };
  const bladeGeo = extrude(AXE_PROFILE, TB);
  const bladePainted = axePaintFlat(bladeGeo, (n, m) => {
    if (n.z > 0.5) return [88, 82, 77];      // camera-facing steel (bands are added in front)
    if (n.y > 0.3) return [104, 96, 89];     // thin lit top edge of the blade
    if (n.x < -0.3) return [180, 168, 155];  // cutting-edge thickness face
    if (n.y < -0.3) return [18, 20, 23];     // underside in shadow
    return [40, 41, 44];                     // poll side
  });
  add(new THREE.Mesh(bladePainted, basic({ vertexColors: true })), 0, hg);

  // ---- chunky poll block, a thick slice of the same outline ---------------
  const pollGeo = extrude(AXE_POLL, TP);
  const pollPainted = axePaintFlat(pollGeo, (n, m) => {
    if (n.z > 0.5) return [88, 82, 77];      // front steel (dark poll face is an overlay)
    if (n.y > 0.3) return [182, 163, 149];   // the lit top face of the poll
    if (n.x < -0.3) return [88, 82, 77];     // the hidden cut at x = 0.20
    if (n.y < -0.3) return [18, 20, 23];     // underside
    return [40, 41, 44];                     // right side of the poll
  });
  add(new THREE.Mesh(pollPainted, basic({ vertexColors: true })), 1, hg);

  // ---- front-face colour bands, flat a hair in front of the relevant face --
  const zBlade = TB * S / 2 + 0.0012 * S;
  const zPoll = TP * S / 2 + 0.0012 * S;
  const panel = (pts, rgb, order, z) => {
    const geo = axePolygonGeo(pts);
    geo.translate(0, 0, z);
    return add(new THREE.Mesh(geo, basic({ color: axeSrgb(...rgb) })), order, hg);
  };
  const band = (x0, x1, rgb, order, z) => panel([
    [x0 * S, axeEdgeY(AXE_BOTTOM, x0) * S], [x1 * S, axeEdgeY(AXE_BOTTOM, x1) * S],
    [x1 * S, axeEdgeY(AXE_TOP, x1) * S], [x0 * S, axeEdgeY(AXE_TOP, x0) * S],
  ], rgb, order, z);

  // pale grind band hugging the cutting edge
  panel([
    [-0.468, 0.259], [-0.497, 0.135], [-0.500, 0.021], [-0.482, -0.130], [-0.459, -0.264], [-0.421, -0.469],
    [-0.375, -0.400], [-0.374, -0.245], [-0.425, 0.021], [-0.383, 0.249],
  ].map(([x, y]) => [x * S, y * S]), [183, 171, 158], 2, zBlade);
  band(-0.140, -0.030, [70, 66, 62], 2, zBlade);       // darker cheek facet
  band(0.217, 0.270, [150, 136, 123], 2, zPoll);        // bright ridge between cheek and poll
  band(0.270, 0.491, [40, 41, 44], 2, zPoll);           // dark poll face

  // ---- handle: an 8-sided faceted haft, thick and warm, knob above the head --
  const hx = 0.270;        // the haft's axis sits right of the head's centre
  const yTop = 0.56, yBot = -2.0;
  const rTop = 0.160, rBot = 0.173;
  const ang = [-90, 2.9, 45.4, 90, 134.6, 177.1, 225, 270].map((d) => d * Math.PI / 180);
  const facetCols = [[150, 98, 59], [108, 72, 42], [48, 36, 22], [44, 32, 21], [44, 32, 21], [48, 36, 22], [108, 72, 42], [150, 98, 59]];
  const hp = [], hc = [];
  const pushTri = (p1, p2, p3, rgb) => {
    const c = axeSrgb(...rgb);
    for (const p of [p1, p2, p3]) { hp.push(p[0] * S, p[1] * S, p[2] * S); hc.push(c.r, c.g, c.b); }
  };
  // The haft runs through the centre of the head's thickness: the head is drawn
  // over it (renderOrder) where they overlap, so the wood shows below and pokes
  // out above the head as the knob - the stick goes through the axe head.
  const P = (i, y, r) => [hx + r * Math.sin(ang[i]), y, r * Math.cos(ang[i])];
  for (let i = 0; i < 8; i++) {
    const j = (i + 1) % 8;
    const col = facetCols[i];
    pushTri(P(i, yTop, rTop), P(i, yBot, rBot), P(j, yBot, rBot), col);
    pushTri(P(i, yTop, rTop), P(j, yBot, rBot), P(j, yTop, rTop), col);
  }
  for (let i = 1; i < 7; i++) pushTri(P(0, yTop, rTop), P(i, yTop, rTop), P(i + 1, yTop, rTop), [155, 102, 60]); // top cap (wound to face +Y)
  const hGeo = new THREE.BufferGeometry();
  hGeo.setAttribute('position', new THREE.Float32BufferAttribute(hp, 3));
  hGeo.setAttribute('color', new THREE.Float32BufferAttribute(hc, 3));
  hGeo.computeVertexNormals();
  // FrontSide only: with depthTest off, back facets drawn later would otherwise
  // paint over the camera-facing ones.
  add(new THREE.Mesh(hGeo, basic({ vertexColors: true })), -1); // drawn before the head

  return g;
}

// ---- Pickaxe viewmodel / world model ------------------------------------
// Warm wooden haft with a faceted dark-steel double-pointed pick head.
// Authored in the same "head at origin, haft down" frame as the axe so the
// existing viewmodel rest/raise/sway poses and swing arc apply unchanged.
function buildPickaxeMesh(scale = 1) {
  const g = new THREE.Group();
  const S = scale;
  const basic = (rgb) => new THREE.MeshBasicMaterial({ color: axeSrgb(...rgb) });
  const add = (geo, rgb, order, x, y, z) => {
    const m = new THREE.Mesh(geo, basic(rgb));
    m.userData.vmOrder = order;
    if (x !== undefined) m.position.set(x * S, y * S, z * S);
    g.add(m); return m;
  };
  // Haft: octagonal warm wood, slightly thicker toward the grip.
  add(new THREE.CylinderGeometry(0.105 * S, 0.13 * S, 2.45 * S, 8), [164, 105, 61], 0, 0, -0.88, 0);
  // Dark leather grip wrap on the lower handle and light wood highlights.
  add(new THREE.CylinderGeometry(0.142 * S, 0.148 * S, 0.50 * S, 8), [64, 43, 29], 1, 0, -1.68, 0);
  add(new THREE.CylinderGeometry(0.145 * S, 0.145 * S, 0.055 * S, 8), [190, 132, 80], 2, 0, -1.42, 0);
  add(new THREE.CylinderGeometry(0.118 * S, 0.118 * S, 0.055 * S, 8), [190, 132, 80], 2, 0, -1.94, 0);
  // Socket/eye block around the top of the haft.
  add(new THREE.BoxGeometry(0.42 * S, 0.34 * S, 0.235 * S), [58, 68, 78], 4, 0, 0.12, 0);
  add(new THREE.BoxGeometry(0.24 * S, 0.38 * S, 0.26 * S), [104, 116, 126], 5, 0, 0.12, 0);
  // Two four-sided tapered pick blades sweeping down and out from the eye.
  for (const side of [-1, 1]) {
    const blade = new THREE.Mesh(new THREE.ConeGeometry(0.215 * S, 1.12 * S, 4), basic([66, 79, 91]));
    blade.userData.vmOrder = 3;
    blade.position.set(side * 0.54 * S, 0.06 * S, 0);
    blade.rotation.z = -side * 1.75;
    g.add(blade);
    // A paler sharpened facet along each point catches the eye at rest.
    const edge = new THREE.Mesh(new THREE.ConeGeometry(0.125 * S, 0.62 * S, 4), basic([156, 171, 181]));
    edge.userData.vmOrder = 4;
    edge.position.set(side * 0.79 * S, 0.012 * S, 0.012 * S);
    edge.rotation.z = -side * 1.75;
    g.add(edge);
  }
  return g;
}

// ---- Bow and arrow models ------------------------------------------------
// Projectile / inventory arrow. Its local +Z points at the arrowhead, the
// tail is at z=-0.55*scale and the exact tip at z=+0.55*scale. A named
// `arrowTip` marker lets tests and the aiming viewmodel read that tip.
function buildArrowMesh(scale = 1) {
  const g = new THREE.Group();
  const S = scale;
  const basic = (opts) => { const m = new THREE.MeshBasicMaterial(opts); return m; };
  const add = (geo, mat, order) => {
    const m = new THREE.Mesh(geo, mat);
    m.userData.vmOrder = order;
    g.add(m); return m;
  };
  // Shaft: warm pale wood with a brighter central highlight strip.
  const shaftGeo = new THREE.CylinderGeometry(0.019 * S, 0.019 * S, 0.95 * S, 8);
  shaftGeo.rotateX(Math.PI / 2);
  shaftGeo.translate(0, 0, -0.075 * S);
  add(shaftGeo, basic({ color: axeSrgb(190, 143, 83) }), 1);
  // Broadhead: dark steel cone, tip exactly at +0.55*S.
  const headGeo = new THREE.ConeGeometry(0.052 * S, 0.16 * S, 8);
  headGeo.rotateX(Math.PI / 2);
  headGeo.translate(0, 0, 0.47 * S);
  add(headGeo, basic({ color: axeSrgb(165, 175, 180) }), 4);
  // Dark ferrule at the head/shaft join and a red nock binding at the tail.
  const collar = new THREE.CylinderGeometry(0.026 * S, 0.026 * S, 0.042 * S, 8);
  collar.rotateX(Math.PI / 2); collar.translate(0, 0, 0.382 * S);
  add(collar, basic({ color: axeSrgb(78, 86, 92) }), 3);
  const bind = new THREE.CylinderGeometry(0.027 * S, 0.027 * S, 0.045 * S, 8);
  bind.rotateX(Math.PI / 2); bind.translate(0, 0, -0.49 * S);
  add(bind, basic({ color: axeSrgb(172, 67, 48) }), 2);
  // Three feather fletchings around the tail: cream with red-tipped accents.
  for (let k = 0; k < 3; k++) {
    const fg = new THREE.BoxGeometry(0.076 * S, 0.005 * S, 0.155 * S);
    fg.translate(0.047 * S, 0, -0.458 * S);
    const feather = add(fg, basic({ color: axeSrgb(k === 1 ? 190 : 232, k === 1 ? 72 : 221, k === 1 ? 51 : 197) }), 0);
    feather.rotation.z = k * (Math.PI * 2 / 3) + 0.25;
    // A darker quill line along the feather.
    const qg = new THREE.BoxGeometry(0.058 * S, 0.006 * S, 0.010 * S);
    qg.translate(0.050 * S, 0, -0.458 * S);
    const quill = add(qg, basic({ color: axeSrgb(90, 56, 42) }), 1);
    quill.rotation.z = feather.rotation.z;
  }
  const tip = new THREE.Object3D();
  tip.name = 'arrowTip';
  tip.position.set(0, 0, 0.55 * S);
  g.add(tip);
  return g;
}

// Update the two visible cable segments from the limb tips to the nock.
function setBowString(g, progress) {
  const d = g.userData.bow;
  if (!d) return;
  const n = d.nockRest.clone().lerp(d.nockDrawn, THREE.MathUtils.clamp(progress, 0, 1));
  const UP = new THREE.Vector3(0, 1, 0);
  for (const [mesh, tip] of [[d.stringUpper, d.tipUpper], [d.stringLower, d.tipLower]]) {
    const dir = n.clone().sub(tip);
    const len = dir.length();
    mesh.position.copy(tip).add(n).multiplyScalar(0.5);
    mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
    mesh.scale.set(0.0065 * d.S, len, 0.0065 * d.S);
  }
  d.nockLocal.copy(n);
}

// Stylized wooden recurve bow with dark cams, green cables and a leather grip.
// Local +Y is the upper limb, -Y the lower limb, -Z the shooting direction.
// `scale` is used for the world item/viewmodel (1 = about 1.68 m tall).
function buildBowMesh(scale = 1) {
  const g = new THREE.Group();
  const S = scale;
  const basic = (opts) => new THREE.MeshBasicMaterial(opts);
  const add = (geo, mat, order) => {
    const m = new THREE.Mesh(geo, mat);
    m.userData.vmOrder = order;
    g.add(m); return m;
  };
  const wood = basic({ color: axeSrgb(129, 66, 40) });
  const woodLight = basic({ color: axeSrgb(164, 91, 51) });
  const leather = basic({ color: axeSrgb(47, 29, 23) });
  const metal = basic({ color: axeSrgb(83, 88, 94) });
  const metalHi = basic({ color: axeSrgb(152, 150, 138) });
  const green = basic({ color: axeSrgb(78, 178, 104) });
  // Limbs curve away toward the belly and curl back at the cam tips.
  const limbPts = [
    [0.000, 0.000, 0.000], [-0.012, 0.115, -0.012], [-0.040, 0.285, -0.030],
    [-0.074, 0.465, -0.040], [-0.079, 0.615, -0.028], [-0.052, 0.725, -0.012],
    [-0.006, 0.800, 0.008], [0.040, 0.840, 0.030],
  ].map(([x, y, z]) => new THREE.Vector3(x * S, y * S, z * S));
  const lowerPts = limbPts.map((p) => new THREE.Vector3(p.x, -p.y, p.z));
  const upperCurve = new THREE.CatmullRomCurve3(limbPts);
  const lowerCurve = new THREE.CatmullRomCurve3(lowerPts);
  add(new THREE.TubeGeometry(upperCurve, 25, 0.027 * S, 7, false), woodLight, 2);
  add(new THREE.TubeGeometry(lowerCurve, 25, 0.027 * S, 7, false), wood, 2);
  // Shorter outer lamination strips give the limbs a two-tone carved look.
  const upperInner = new THREE.CatmullRomCurve3(limbPts.slice(1, 7).map((p) => new THREE.Vector3(p.x + 0.014 * S, p.y, p.z - 0.007 * S)));
  const lowerInner = new THREE.CatmullRomCurve3(lowerPts.slice(1, 7).map((p) => new THREE.Vector3(p.x + 0.014 * S, p.y, p.z - 0.007 * S)));
  add(new THREE.TubeGeometry(upperInner, 20, 0.015 * S, 6, false), wood, 3);
  add(new THREE.TubeGeometry(lowerInner, 20, 0.015 * S, 6, false), woodLight, 3);
  // Chunky wrapped riser/grip, with two narrow lighter binding rings.
  const grip = add(new THREE.CylinderGeometry(0.048 * S, 0.056 * S, 0.255 * S, 8), leather, 5);
  for (const yy of [-0.085, 0.0, 0.085]) {
    const ring = add(new THREE.TorusGeometry(0.052 * S, 0.010 * S, 6, 12), woodLight, 6);
    ring.position.y = yy * S; ring.rotation.x = Math.PI / 2;
  }
  // Cams/wheels at both recurved tips.
  const tipUpper = limbPts[limbPts.length - 1].clone();
  const tipLower = tipUpper.clone(); tipLower.y *= -1;
  for (const tip of [tipUpper, tipLower]) {
    const cam = add(new THREE.TorusGeometry(0.048 * S, 0.014 * S, 7, 18), metal, 4);
    cam.position.copy(tip);
    const hub = add(new THREE.CircleGeometry(0.031 * S, 14), metalHi, 5);
    hub.material.side = THREE.DoubleSide;
    hub.position.copy(tip); hub.position.z += 0.004 * S;
    const pin = add(new THREE.CircleGeometry(0.011 * S, 10), metal, 6);
    pin.material.side = THREE.DoubleSide;
    pin.position.copy(tip); pin.position.z += 0.006 * S;
  }
  // Cables are real cylinders so they read clearly at the doubled UI scale.
  const unitStr = new THREE.CylinderGeometry(1, 1, 1, 6);
  const stringUpper = add(unitStr, green, 8);
  const stringLower = add(unitStr, green, 8);
  stringUpper.frustumCulled = false; stringLower.frustumCulled = false;
  g.userData.bow = {
    S, stringUpper, stringLower, tipUpper, tipLower,
    nockRest: new THREE.Vector3(0.040 * S, 0, 0.030 * S),
    nockDrawn: new THREE.Vector3(0.040 * S, 0, 0.325 * S),
    nockLocal: new THREE.Vector3(0.040 * S, 0, 0.030 * S),
  };
  setBowString(g, 0);
  return g;
}

// Slot icons are drawn once to a canvas and reused as CSS background images.
function makeAxeIconUrl() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.lineJoin = 'round';
  c.lineCap = 'round';
  // Handle: a diagonal stick from the bottom-left to the head at the top-right.
  c.beginPath();
  c.moveTo(22, 52);
  c.lineTo(42, 18);
  c.strokeStyle = '#5f4628';
  c.lineWidth = 10;
  c.stroke();
  c.strokeStyle = '#a0764c';
  c.lineWidth = 6;
  c.stroke();
  // Head: a wedge around the handle's top end; the cutting edge faces the
  // top-left, so the wide edge sits away from the grip and tapers into it.
  c.beginPath();
  c.moveTo(23.6, 17.7); // lower point of the cutting edge
  c.lineTo(32.8, 2.1);  // upper point of the cutting edge
  c.lineTo(45, 12.8);   // back corner, upper
  c.lineTo(39, 23.2);   // back corner, lower
  c.closePath();
  c.fillStyle = '#b8c0c8';
  c.strokeStyle = '#7c848c';
  c.lineWidth = 2;
  c.fill();
  c.stroke();
  // Bright bevel along the cutting edge.
  c.beginPath();
  c.moveTo(23.6, 17.7);
  c.lineTo(32.8, 2.1);
  c.strokeStyle = '#e8edf2';
  c.lineWidth = 2;
  c.stroke();
  return cv.toDataURL();
}
ITEMS.axe.iconUrl = makeAxeIconUrl();

// Wood: a cut log seen slightly from the side â€” bark body with a ringed end
// face, drawn in the same flat style as the axe icon.
function makeWoodIconUrl() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  // Bark body.
  c.beginPath();
  c.moveTo(18, 18);
  c.lineTo(50, 18);
  c.quadraticCurveTo(60, 32, 50, 46);
  c.lineTo(18, 46);
  c.quadraticCurveTo(12, 32, 18, 18);
  c.closePath();
  c.fillStyle = '#8a6240';
  c.fill();
  c.strokeStyle = '#5c3f26';
  c.lineWidth = 2;
  c.stroke();
  // Bark streaks along the body.
  c.strokeStyle = 'rgba(58,38,20,0.55)';
  c.lineWidth = 1.5;
  c.beginPath(); c.moveTo(24, 24); c.lineTo(46, 24); c.stroke();
  c.beginPath(); c.moveTo(22, 33); c.lineTo(50, 33); c.stroke();
  c.beginPath(); c.moveTo(26, 40); c.lineTo(44, 40); c.stroke();
  // Cut end face with growth rings.
  c.beginPath();
  c.ellipse(19, 32, 7, 14, 0, 0, Math.PI * 2);
  c.fillStyle = '#c9a066';
  c.fill();
  c.strokeStyle = '#7a5836';
  c.lineWidth = 2;
  c.stroke();
  c.strokeStyle = '#a3804e';
  c.lineWidth = 1.5;
  c.beginPath(); c.ellipse(19, 32, 4.5, 9, 0, 0, Math.PI * 2); c.stroke();
  c.beginPath(); c.ellipse(19, 32, 2, 4, 0, 0, Math.PI * 2); c.stroke();
  return cv.toDataURL();
}
ITEMS.wood.iconUrl = makeWoodIconUrl();

// Bow icon: a curved wooden bow with green string and a nocked arrow.
function makeBowIconUrl() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.lineCap = 'round';
  c.lineJoin = 'round';
  // Upper and lower curved limbs.
  c.strokeStyle = '#7a4528';
  c.lineWidth = 5;
  c.beginPath(); c.moveTo(44, 6); c.quadraticCurveTo(16, 10, 24, 32); c.quadraticCurveTo(16, 54, 44, 58); c.stroke();
  c.strokeStyle = '#b06a3c';
  c.lineWidth = 2;
  c.beginPath(); c.moveTo(43, 6); c.quadraticCurveTo(17, 11, 25, 32); c.quadraticCurveTo(17, 53, 43, 58); c.stroke();
  // Grip.
  c.strokeStyle = '#3a2419'; c.lineWidth = 6;
  c.beginPath(); c.moveTo(25, 25); c.lineTo(25, 39); c.stroke();
  // Green string, drawn back to the arrow nock.
  c.strokeStyle = '#61b56b'; c.lineWidth = 2;
  c.beginPath(); c.moveTo(44, 6); c.lineTo(31, 32); c.lineTo(44, 58); c.stroke();
  // Nocked arrow pointing left across the bow.
  c.strokeStyle = '#d7b070'; c.lineWidth = 2.5;
  c.beginPath(); c.moveTo(59, 32); c.lineTo(10, 32); c.stroke();
  c.beginPath(); c.moveTo(6, 32); c.lineTo(14, 27); c.lineTo(14, 37); c.closePath();
  c.fillStyle = '#b8c0c8'; c.fill();
  c.strokeStyle = '#c6533f'; c.lineWidth = 2.5;
  c.beginPath(); c.moveTo(59, 32); c.lineTo(52, 26); c.moveTo(59, 32); c.lineTo(52, 38); c.stroke();
  return cv.toDataURL();
}
ITEMS.bow.iconUrl = makeBowIconUrl();

// Arrow icon: diagonal fletched shaft with a steel broadhead.
function makeArrowIconUrl() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.strokeStyle = '#c99959'; c.lineWidth = 4;
  c.beginPath(); c.moveTo(12, 52); c.lineTo(48, 16); c.stroke();
  c.strokeStyle = '#f0d29a'; c.lineWidth = 1.4;
  c.beginPath(); c.moveTo(13, 50); c.lineTo(48, 16); c.stroke();
  // Broadhead.
  c.beginPath(); c.moveTo(54, 10); c.lineTo(38, 16); c.lineTo(48, 26); c.closePath();
  c.fillStyle = '#b8c0c8'; c.fill();
  c.strokeStyle = '#737d86'; c.lineWidth = 1.5; c.stroke();
  // Red and cream fletching feathers.
  c.fillStyle = '#c6533f';
  c.beginPath(); c.moveTo(11, 42); c.lineTo(22, 41); c.lineTo(17, 53); c.lineTo(8, 54); c.closePath(); c.fill();
  c.fillStyle = '#efe6cf';
  c.beginPath(); c.moveTo(22, 52); c.lineTo(23, 41); c.lineTo(11, 54); c.lineTo(12, 60); c.closePath(); c.fill();
  c.strokeStyle = '#552e20'; c.lineWidth = 3;
  c.beginPath(); c.moveTo(11, 53); c.lineTo(13, 50); c.stroke();
  return cv.toDataURL();
}
ITEMS.arrow.iconUrl = makeArrowIconUrl();

// Pickaxe icon: warm wooden haft with a curved dark-steel double head.
function makePickaxeIconUrl() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.lineCap = 'round'; c.lineJoin = 'round';
  c.strokeStyle = '#8f5e36'; c.lineWidth = 6;
  c.beginPath(); c.moveTo(22, 55); c.lineTo(39, 19); c.stroke();
  c.strokeStyle = '#c08b56'; c.lineWidth = 2;
  c.beginPath(); c.moveTo(20.5, 52); c.lineTo(37.5, 19); c.stroke();
  c.strokeStyle = '#4d5863'; c.lineWidth = 8;
  c.beginPath(); c.moveTo(12, 28); c.quadraticCurveTo(29, 4, 52, 19); c.stroke();
  c.strokeStyle = '#aeb9c1'; c.lineWidth = 3;
  c.beginPath(); c.moveTo(14, 23); c.quadraticCurveTo(29, 3, 50, 14); c.stroke();
  c.fillStyle = '#34404a'; c.fillRect(34, 14, 8, 10);
  return cv.toDataURL();
}
ITEMS.pickaxe.iconUrl = makePickaxeIconUrl();

function makeResourceIconUrl(kind) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.lineJoin = 'round';
  const rock = (fill, stroke) => {
    c.beginPath();
    c.moveTo(10, 38); c.lineTo(18, 20); c.lineTo(33, 11); c.lineTo(51, 21);
    c.lineTo(55, 40); c.lineTo(42, 53); c.lineTo(21, 51); c.closePath();
    c.fillStyle = fill; c.fill(); c.strokeStyle = stroke; c.lineWidth = 2; c.stroke();
  };
  if (kind === 'stone') {
    rock('#9ba1a5', '#626a70');
    c.strokeStyle = 'rgba(230,235,238,0.55)'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(18, 20); c.lineTo(33, 11); c.lineTo(51, 21); c.lineTo(40, 28); c.closePath(); c.stroke();
  } else if (kind === 'metal_ore') {
    rock('#545d66', '#252c35');
    c.strokeStyle = '#10161d'; c.lineWidth = 4;
    c.beginPath(); c.moveTo(15, 30); c.lineTo(28, 25); c.lineTo(38, 32); c.lineTo(53, 29); c.stroke();
    c.strokeStyle = '#b9c6cf'; c.lineWidth = 1.4;
    c.beginPath(); c.moveTo(23, 20); c.lineTo(30, 18); c.moveTo(42, 40); c.lineTo(49, 37); c.stroke();
  } else if (kind === 'hq_metal_ore') {
    rock('#46515d', '#18212a');
    c.strokeStyle = '#d9ecf4'; c.lineWidth = 2.5;
    c.beginPath(); c.moveTo(18, 32); c.lineTo(30, 23); c.lineTo(38, 34); c.lineTo(50, 24); c.stroke();
    c.fillStyle = '#fff3a8';
    for (const [x, y] of [[26, 18], [43, 37], [18, 42]]) { c.beginPath(); c.arc(x, y, 2, 0, Math.PI * 2); c.fill(); }
  } else {
    rock('#878d91', '#565d63');
    c.strokeStyle = '#e8c62f'; c.lineWidth = 4;
    c.beginPath(); c.moveTo(14, 34); c.lineTo(27, 28); c.lineTo(36, 36); c.lineTo(52, 31); c.stroke();
    c.strokeStyle = '#fff17a'; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(15, 36); c.lineTo(27, 31); c.lineTo(36, 39); c.lineTo(50, 34); c.stroke();
  }
  return cv.toDataURL();
}
ITEMS.stone.iconUrl = makeResourceIconUrl('stone');
ITEMS.metal_ore.iconUrl = makeResourceIconUrl('metal_ore');
ITEMS.high_quality_metal_ore.iconUrl = makeResourceIconUrl('hq_metal_ore');
ITEMS.sulfur_ore.iconUrl = makeResourceIconUrl('sulfur_ore');

// Building-plan icon: a clipboard with a little isometric house on it.
function makeBuildPlanIconUrl() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.lineJoin = 'round';
  c.lineCap = 'round';
  // Clipboard board.
  c.beginPath();
  c.roundRect(14, 10, 36, 46, 4);
  c.fillStyle = '#b8945f';
  c.fill();
  c.strokeStyle = '#7a5c34';
  c.lineWidth = 2;
  c.stroke();
  // Clip at the top.
  c.beginPath();
  c.roundRect(25, 5, 14, 8, 2);
  c.fillStyle = '#8f8f8f';
  c.fill();
  // Isometric house: body + roof + door.
  c.beginPath();
  c.moveTo(24, 34); c.lineTo(38, 34); c.lineTo(38, 48); c.lineTo(24, 48); c.closePath();
  c.fillStyle = '#e8e2d2'; c.fill();
  c.strokeStyle = '#9a8a6a'; c.lineWidth = 1.5; c.stroke();
  c.beginPath();
  c.moveTo(21, 34); c.lineTo(31, 24); c.lineTo(41, 34); c.closePath();
  c.fillStyle = '#a85a3a'; c.fill();
  c.beginPath();
  c.rect(29, 41, 5, 7);
  c.fillStyle = '#6a4a2a'; c.fill();
  return cv.toDataURL();
}
ITEMS.build_plan.iconUrl = makeBuildPlanIconUrl();

// Door item icon: a warm wooden panelled door with dark braces and a brass knob.
function makeDoorIconUrl() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.lineJoin = 'round'; c.lineCap = 'round';
  c.fillStyle = '#4a2f1b';
  c.beginPath(); c.roundRect(12, 5, 40, 55, 3); c.fill();
  c.fillStyle = '#9a6438';
  c.beginPath(); c.roundRect(16, 8, 32, 49, 2); c.fill();
  c.strokeStyle = '#6f4424'; c.lineWidth = 1.5;
  for (const x of [24, 32, 40]) { c.beginPath(); c.moveTo(x, 8); c.lineTo(x, 57); c.stroke(); }
  c.fillStyle = '#7d512c';
  c.fillRect(16, 13, 32, 6); c.fillRect(16, 46, 32, 6);
  c.strokeStyle = '#5e3b20'; c.lineWidth = 3;
  c.beginPath(); c.moveTo(19, 46); c.lineTo(45, 17); c.stroke();
  c.fillStyle = '#343b44';
  c.fillRect(15, 20, 8, 3); c.fillRect(15, 42, 8, 3);
  c.beginPath(); c.arc(41, 32, 3.6, 0, Math.PI * 2);
  c.fillStyle = '#e7bd62'; c.fill();
  c.strokeStyle = '#7d5c22'; c.lineWidth = 1; c.stroke();
  return cv.toDataURL();
}
ITEMS.door.iconUrl = makeDoorIconUrl();

// Ladder icon: two warm wooden rails with pale rungs.
function makeLadderIconUrl() {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.lineCap = 'round'; c.lineJoin = 'round';
  c.strokeStyle = '#5b351c'; c.lineWidth = 10;
  c.beginPath(); c.moveTo(18, 56); c.lineTo(26, 8); c.moveTo(46, 56); c.lineTo(38, 8); c.stroke();
  c.strokeStyle = '#bd8244'; c.lineWidth = 6;
  c.beginPath(); c.moveTo(18, 56); c.lineTo(26, 8); c.moveTo(46, 56); c.lineTo(38, 8); c.stroke();
  c.strokeStyle = '#e0b575'; c.lineWidth = 4;
  for (const [y, l, r] of [[47, 19, 45], [37, 21, 43], [27, 23, 41], [17, 25, 39]]) {
    c.beginPath(); c.moveTo(l, y); c.lineTo(r, y - 1); c.stroke();
  }
  c.fillStyle = '#3a3632';
  c.beginPath(); c.arc(18, 56, 3, 0, Math.PI * 2); c.arc(46, 56, 3, 0, Math.PI * 2); c.fill();
  return cv.toDataURL();
}
ITEMS.ladder.iconUrl = makeLadderIconUrl();

// Furnace icon: a little terracotta kiln with a glowing arched mouth.
function makeFurnaceIconUrl() {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.lineJoin = 'round'; c.lineCap = 'round';
  const body = c.createLinearGradient(8, 0, 56, 0);
  body.addColorStop(0, '#8f4e35'); body.addColorStop(.42, '#d08a5e'); body.addColorStop(1, '#9a5438');
  c.fillStyle = body;
  c.beginPath();
  c.moveTo(12, 58); c.quadraticCurveTo(4, 36, 17, 23); c.quadraticCurveTo(22, 18, 22, 10);
  c.lineTo(42, 10); c.quadraticCurveTo(42, 18, 47, 23); c.quadraticCurveTo(60, 36, 52, 58);
  c.closePath(); c.fill();
  c.strokeStyle = '#5f2c1d'; c.lineWidth = 2; c.stroke();
  c.fillStyle = '#7d412c'; c.beginPath(); c.roundRect(19, 7, 26, 6, 2); c.fill();
  c.fillStyle = '#4a2218'; c.beginPath(); c.roundRect(24, 4, 16, 5, 1.5); c.fill();
  c.fillStyle = '#23100b'; c.beginPath(); c.moveTo(25, 55); c.lineTo(25, 42); c.arc(32, 42, 7, Math.PI, 0); c.lineTo(39, 55); c.closePath(); c.fill();
  c.fillStyle = '#ff9b32'; c.beginPath(); c.moveTo(32, 55); c.quadraticCurveTo(25, 49, 30, 43); c.quadraticCurveTo(34, 47, 32, 55); c.fill();
  c.fillStyle = '#ffe59a'; c.beginPath(); c.moveTo(32, 55); c.quadraticCurveTo(29, 51, 32, 47); c.quadraticCurveTo(35, 51, 32, 55); c.fill();
  c.strokeStyle = 'rgba(255,207,159,.43)'; c.lineWidth = 1.5;
  c.beginPath(); c.moveTo(20, 27); c.quadraticCurveTo(14, 38, 19, 52); c.stroke();
  return cv.toDataURL();
}
ITEMS.furnace.iconUrl = makeFurnaceIconUrl();

function makeRefinedIconUrl(kind) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  c.lineJoin = 'round'; c.lineCap = 'round';
  if (kind === 'metal' || kind === 'high_quality_metal') {
    const hq = kind === 'high_quality_metal';
    const g = c.createLinearGradient(6, 18, 56, 50);
    if (hq) { g.addColorStop(0, '#ffffff'); g.addColorStop(.35, '#c7efff'); g.addColorStop(.66, '#9ec9e6'); g.addColorStop(1, '#e7d9b4'); }
    else { g.addColorStop(0, '#d6dce1'); g.addColorStop(.42, '#919ba5'); g.addColorStop(1, '#5d6873'); }
    const ingot = (pts, fill) => { c.beginPath(); pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath(); c.fillStyle = fill; c.fill(); c.strokeStyle = hq ? '#f8fcff' : '#43505b'; c.lineWidth = 1.8; c.stroke(); };
    ingot([[17, 20], [41, 20], [49, 30], [25, 30]], hq ? '#eaf9ff' : '#c4ccd3');
    ingot([[11, 30], [25, 30], [49, 30], [55, 42], [39, 49], [17, 49], [7, 40]], g);
    ingot([[39, 49], [55, 42], [55, 48], [43, 53]], hq ? '#b1d8ee' : '#687581');
    ingot([[7, 40], [17, 49], [17, 54], [7, 47]], hq ? '#93c5e1' : '#4e5a65');
    c.strokeStyle = hq ? '#ffffff' : '#e9eef2'; c.lineWidth = hq ? 2.2 : 1.5;
    c.beginPath(); c.moveTo(16, 34); c.lineTo(39, 34); c.stroke();
    if (hq) { c.fillStyle = '#fff8c9'; for (const [x, y] of [[47, 24], [18, 40], [37, 45]]) { c.beginPath(); c.arc(x, y, 1.7, 0, Math.PI * 2); c.fill(); } }
  } else if (kind === 'sulfur') {
    const crystal = (pts, fill, stroke) => { c.beginPath(); pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath(); c.fillStyle = fill; c.fill(); c.strokeStyle = stroke; c.lineWidth = 1.8; c.stroke(); };
    crystal([[8, 46], [20, 37], [28, 50], [15, 56]], '#d7a618', '#8a6a0c');
    crystal([[20, 37], [29, 15], [40, 22], [33, 38], [28, 50]], '#ffe146', '#aa820c');
    crystal([[29, 15], [40, 22], [34, 32], [29, 25]], '#fff68f');
    crystal([[33, 38], [46, 31], [57, 42], [50, 54], [39, 52]], '#f3c927', '#9a740d');
    crystal([[46, 31], [54, 35], [57, 42], [49, 38]], '#fff27a');
    c.fillStyle = '#fffbd0'; c.beginPath(); c.arc(33, 25, 1.6, 0, Math.PI * 2); c.arc(24, 45, 1.4, 0, Math.PI * 2); c.fill();
  } else if (kind === 'charcoal') {
    const lump = (pts, fill, edge) => { c.beginPath(); pts.forEach(([x, y], i) => i ? c.lineTo(x, y) : c.moveTo(x, y)); c.closePath(); c.fillStyle = fill; c.fill(); c.strokeStyle = edge; c.lineWidth = 1.7; c.stroke(); };
    lump([[11, 27], [30, 12], [39, 19], [35, 35], [18, 41]], '#2a2a2d', '#606068');
    lump([[36, 34], [52, 26], [58, 39], [47, 52], [33, 48]], '#222226', '#525259');
    lump([[13, 40], [34, 35], [42, 46], [37, 56], [18, 56], [8, 48]], '#333338', '#6e6e76');
    c.strokeStyle = 'rgba(166,166,176,.55)'; c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(18, 27); c.lineTo(30, 18); c.lineTo(34, 24); c.stroke();
    c.beginPath(); c.moveTo(40, 41); c.lineTo(52, 32); c.stroke();
    c.fillStyle = '#ff9b46'; c.beginPath(); c.arc(48, 47, 1.4, 0, Math.PI * 2); c.arc(27, 36, 1.1, 0, Math.PI * 2); c.fill();
  }
  return cv.toDataURL();
}
ITEMS.metal.iconUrl = makeRefinedIconUrl('metal');
ITEMS.high_quality_metal.iconUrl = makeRefinedIconUrl('high_quality_metal');
ITEMS.sulfur.iconUrl = makeRefinedIconUrl('sulfur');
ITEMS.charcoal.iconUrl = makeRefinedIconUrl('charcoal');

// Builders for the carried/dropped resource chunks, tied log bundle and the
// rolled blueprint. Shared by the viewmodel and buildItemMesh (world drops).
const ITEM_MODELS = createItemModels({
  resourceNodeGeo, resourceMats, renderer, capFog, mulberry32, smoothstep, HIGH_QUALITY_RESOURCE_KIND,
});
const {
  RESOURCE_ITEM_KIND, ITEM_VIEWMODEL_BUILDERS, ITEM_VIEWMODEL_POSES,
  buildResourceItemMesh, buildWoodBundleMesh, buildBlueprintMesh,
} = ITEM_MODELS;
for (const [id, def] of Object.entries(ITEM_VIEWMODEL_BUILDERS)) {
  ITEMS[id].viewmodel = { kind: def.kind, scale: def.scale };
}
// The clay furnace viewmodel is literally the placed model at a smaller scale.
ITEM_VIEWMODEL_BUILDERS.furnace = { kind: 'furnace', scale: 0.20 };
ITEM_VIEWMODEL_POSES.furnace = { rest: { p: [0.29, -0.255, -0.585], r: [0.075, 0.20, 0.018] } };
ITEMS.furnace.viewmodel = { kind: 'furnace', scale: 0.20 };

// ---- Inventory state ----
const INV_COLS = 6;
const INV_ROWS = 5;
const HOTBAR_ROW = 4;
const HOTBAR_START = INV_COLS * HOTBAR_ROW; // 24
// One authoritative definition for both a fresh join and a death respawn.
// Always return new stack objects so later pickups/loot never mutate defaults.
function makeDefaultInventory() {
  const fresh = new Array(INV_COLS * INV_ROWS).fill(null);
  fresh[HOTBAR_START] = { id: 'axe', count: 1 }; // hotbar 1
  fresh[HOTBAR_START + 1] = { id: 'build_plan', count: 1 }; // hotbar 2, never consumed
  fresh[HOTBAR_START + 2] = { id: 'bow', count: 1 }; // hotbar 3
  fresh[HOTBAR_START + 3] = { id: 'arrow', count: 40 }; // hotbar 4, starting ammunition
  fresh[HOTBAR_START + 4] = { id: 'pickaxe', count: 1 }; // hotbar 5
  fresh[HOTBAR_START + 5] = { id: 'door', count: 3 }; // hotbar 6
  fresh[0] = { id: 'ladder', count: 5 }; // first upper slot
  fresh[1] = { id: 'furnace', count: 6 }; // second upper slot
  return fresh;
}
const inv = makeDefaultInventory();
let selected = 0; // selected hotbar index, 0..5
let invOpen = false;
let furnaceOpen = false;   // clay furnace workbench dialog is open
let furnaceOpenRec = null; // the placed furnace record its slots edit
let furnaceRadialOpen = false; // hold-E two-choice radial on a furnace
let furnaceRadialHi = -1;
let furnaceRadialRec = null;
let furnaceHold = null; // { rec, t, active, down } while E is held on a furnace
let backpackOpen = false; // dead player's lootable storage dialog is open
let backpackOpenRec = null;

const upperEl = document.getElementById('inv-upper');
const hotbarEl = document.getElementById('hotbar');
const titleEl = document.getElementById('inv-title');
const pickupEl = document.getElementById('pickup');
const ghostEl = document.getElementById('drag-ghost');
const slotEls = [];

const countEls = [];

function buildSlots() {
  for (let i = 0; i < INV_COLS * INV_ROWS; i++) {
    const el = document.createElement('div');
    el.className = 'slot';
    el.dataset.slot = String(i);
    const cnt = document.createElement('span');
    cnt.className = 'count';
    el.appendChild(cnt);
    if (i >= HOTBAR_START) {
      const num = document.createElement('span');
      num.className = 'num';
      num.textContent = String(i - HOTBAR_START + 1);
      el.appendChild(num);
    }
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      if (i >= HOTBAR_START) selectHotbar(i - HOTBAR_START);
      if ((invOpen || furnaceOpen || backpackOpen) && inv[i]) startDrag(i);
    });
    (i < HOTBAR_START ? upperEl : hotbarEl).appendChild(el);
    slotEls.push(el);
    countEls.push(cnt);
  }
}
buildSlots();

function renderSlots() {
  for (let i = 0; i < slotEls.length; i++) {
    const el = slotEls[i];
    const item = inv[i];
    el.style.backgroundImage = item ? 'url("' + ITEMS[item.id].iconUrl + '")' : '';
    countEls[i].textContent = item && item.count > 1 ? 'x' + item.count : '';
    el.classList.toggle('sel', i >= HOTBAR_START && i - HOTBAR_START === selected);
  }
}

// Adds items to the inventory, stacking onto a slot of the same id first.
// Returns the slot the stack went into, or -1 if nothing fits.
function addItem(id, count) {
  const max = ITEMS[id].stack || 1;
  for (let i = 0; i < inv.length && count > 0; i++) {
    const it = inv[i];
    if (it && it.id === id && it.count < max) {
      const add = Math.min(count, max - it.count);
      it.count += add;
      count -= add;
      if (count <= 0) { renderSlots(); return i; }
    }
  }
  while (count > 0) {
    // Hotbar slots fill first so freshly gathered items are visible at a glance.
    let free = -1;
    for (let i = HOTBAR_START; i < inv.length; i++) {
      if (inv[i] === null) { free = i; break; }
    }
    if (free < 0) free = inv.indexOf(null);
    if (free < 0) return -1;
    const add = Math.min(count, max);
    inv[free] = { id, count: add };
    count -= add;
    if (count <= 0) { renderSlots(); return free; }
  }
  return -1; // unreachable: every unit placed above
}

// ---- Shared text chat ---------------------------------------------------
// T opens a one-line chat input (releasing pointer lock to type). Enter sends
// the message and closes the chat; Tab closes/discards it. Both close paths
// call requestLock(), so the hidden cursor immediately belongs to camera look
// again (or enters the soft-lock grace if the browser momentarily refuses the
// native lock). Every message is rendered with textContent, never innerHTML.
let chatOpen = false;
let chatLocalSeq = 0;
const chatMessages = [];
const chatEl = document.getElementById('chat');
const chatLogEl = document.getElementById('chat-log');
const chatInputEl = document.getElementById('chat-input');
const CHAT_CLIENT_MAX = 300;
const CHAT_CLIENT_HISTORY = 100;

function updateChatVisibility() {
  const visible = started || chatOpen || chatMessages.length > 0;
  chatEl.classList.toggle('visible', visible);
  if (visible) chatEl.setAttribute('aria-hidden', 'false');
  else chatEl.setAttribute('aria-hidden', 'true');
}

function addChatMessage(raw) {
  if (!raw || typeof raw.text !== 'string') return null;
  const text = raw.text.trim().slice(0, CHAT_CLIENT_MAX);
  if (!text) return null;
  const id = raw.id !== undefined && raw.id !== null ? raw.id : 'local-' + (++chatLocalSeq);
  if (chatMessages.some((m) => m.id === id)) return null;
  const rec = {
    id, from: typeof raw.from === 'string' ? raw.from : (MP && MP.id) || 'local',
    name: typeof raw.name === 'string' && raw.name ? raw.name : 'Wanderer',
    color: typeof raw.color === 'string' ? raw.color : '#9dd8ff',
    text, at: Number(raw.at) || Date.now(),
  };
  chatMessages.push(rec);
  while (chatMessages.length > CHAT_CLIENT_HISTORY) chatMessages.shift();
  const line = document.createElement('div');
  line.className = 'chat-line' + (MP && rec.from === MP.id ? ' own' : '');
  const name = document.createElement('span');
  name.className = 'chat-name';
  name.textContent = rec.name;
  name.style.color = /^#[0-9a-fA-F]{3,8}$/.test(rec.color) ? rec.color : '#9dd8ff';
  const body = document.createElement('span');
  body.className = 'chat-text';
  body.textContent = rec.text;
  line.appendChild(name); line.appendChild(body);
  chatLogEl.appendChild(line);
  while (chatLogEl.children.length > CHAT_CLIENT_HISTORY) chatLogEl.removeChild(chatLogEl.firstChild);
  chatLogEl.scrollTop = chatLogEl.scrollHeight;
  updateChatVisibility();
  return rec;
}

function resetChatHistory(history) {
  chatMessages.length = 0;
  chatLogEl.replaceChildren();
  for (const m of Array.isArray(history) ? history.slice(-CHAT_CLIENT_HISTORY) : []) addChatMessage(m);
  updateChatVisibility();
}

function openChat() {
  if (playerDead || chatOpen || optionsOpen || invOpen || furnaceOpen || furnaceRadialOpen || backpackOpen || BUILD.radialOpen || !hasPointerControl()) return false;
  chatOpen = true;
  for (const k in keys) keys[k] = false; // no movement key stays latched while typing
  setSoftLock(false);
  chatInputEl.value = '';
  chatEl.classList.add('open');
  updateChatVisibility();
  if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  locked = false;
  syncOverlay();
  try { chatInputEl.focus({ preventScroll: true }); } catch (e) { try { chatInputEl.focus(); } catch (e2) { /* ignore */ } }
  return true;
}

function closeChat(relock = true) {
  if (!chatOpen) return;
  chatOpen = false;
  chatEl.classList.remove('open');
  try { chatInputEl.blur(); } catch (e) { /* ignore */ }
  chatInputEl.value = '';
  if (relock) requestLock();
  syncOverlay();
  updateChatVisibility();
}

function sendChatMessage() {
  if (!chatOpen) return false;
  const text = chatInputEl.value.trim();
  if (!text) return false; // keep the composer open until there is something to send
  let sent = false;
  if (MP && MP.online) sent = MP.sendChat(text);
  if (!sent) {
    // Offline solo fallback: the local chat still works even without a room.
    addChatMessage({ from: (MP && MP.id) || 'local', name: (MP && MP.name) || 'You',
      color: (MP && MP.color) || '#ffd27f', text, at: Date.now() });
  }
  closeChat(true); // sending always hands the hidden cursor straight back to camera control
  return true;
}

function syncOverlay() {
  // The start title/prompt exists only until the first successful lock. After
  // that Escape/options (or any other pointer-lock release) only ever shows the
  // relevant game UI: there is no controls/pause screen to pop back up.
  overlay.style.display = (!started && !playerDead && !invOpen && !BUILD.radialOpen && !optionsOpen && !furnaceOpen && !furnaceRadialOpen && !backpackOpen && !chatOpen) ? 'flex' : 'none';
  crosshair.style.display = ((locked || softLocked) && !playerDead && !optionsOpen && !furnaceOpen && !furnaceRadialOpen && !backpackOpen && !chatOpen) ? 'block' : 'none';
}

function requestLock() {
  if (playerDead) return;
  // Hide the cursor and keep camera look alive straight away; a successful
  // pointerlockchange clears the grace state in favour of the native lock.
  setSoftLock(true);
  try {
    const p = renderer.domElement.requestPointerLock();
    if (p && p.catch) p.catch(() => {});
  } catch (e) { /* older browsers: ignore */ }
}

// ---- Vitals HUD + damage / death / respawn ------------------------------
// The DOM bars are the single visual source for health, water and hunger.
// renderVitals() is cheap and only runs on an actual vital change (or once at
// startup), so there is no per-frame layout work for the HUD.
const vitalEls = {};
for (const key of ['health', 'water', 'hunger']) {
  const root = document.getElementById('vital-' + key);
  vitalEls[key] = root ? { root, fill: root.querySelector('.vital-fill') } : null;
}
const deathEl = document.getElementById('death-screen');
const deathMessageEl = document.getElementById('death-message');
const respawnBtn = document.getElementById('respawn-btn');

function renderVitals(flashDamage = false) {
  const rows = [
    ['health', health, MAX_HEALTH], ['water', waterLevel, MAX_WATER], ['hunger', hunger, MAX_HUNGER],
  ];
  for (const [key, value, max] of rows) {
    const ui = vitalEls[key];
    if (!ui) continue;
    const clamped = Math.max(0, Math.min(max, value));
    const shown = Math.round(clamped * 10) / 10;
    ui.fill.style.width = (clamped / max * 100).toFixed(3) + '%';
    ui.root.dataset.value = String(shown);
    ui.root.setAttribute('aria-valuenow', String(shown));
    ui.root.setAttribute('aria-valuetext', Math.round(clamped) + ' out of ' + max);
    if (key === 'health') ui.root.classList.toggle('critical', !playerDead && health > 0 && health <= 25);
  }
  if (flashDamage && vitalEls.health) {
    const root = vitalEls.health.root;
    root.classList.remove('hit');
    void root.offsetWidth; // restart the flash even on a rapid second hit
    root.classList.add('hit');
  }
}

function vitalsSnapshot() {
  return {
    health, hunger, water: waterLevel, alive: !playerDead, dead: playerDead,
    maxHealth: MAX_HEALTH, maxHunger: MAX_HUNGER, maxWater: MAX_WATER,
    healthPercent: health / MAX_HEALTH * 100, hungerPercent: hunger / MAX_HUNGER * 100,
    waterPercent: waterLevel / MAX_WATER * 100,
    lastDamage: lastDamage ? { ...lastDamage } : null, deathCause: deathCause || null,
  };
}

function deathMessageFor(cause) {
  switch (String(cause || '').toLowerCase()) {
    case 'fall': case 'fall_damage': return 'The fall was too much.';
    case 'arrow': return 'An arrow found its mark.';
    case 'headshot': return 'A shot found its mark.';
    default: return 'The island claimed you.';
  }
}

// The one damage entry point gameplay systems use. It ignores non-positive or
// non-finite amounts and anything arriving after death, clamps health at zero,
// flashes/updates the HUD, and streams the new vitals to the shared room. It
// returns the amount actually applied so damage callers can log/reproduce it.
function damagePlayer(amount, cause = 'damage') {
  const n = Number(amount);
  if (playerDead) return { ok: false, applied: 0, health, dead: true, reason: 'dead' };
  if (!Number.isFinite(n) || n <= 0) return { ok: false, applied: 0, health, dead: false, reason: 'invalid' };
  const applied = Math.min(health, n);
  health = Math.max(0, health - applied);
  const label = typeof cause === 'string' && cause.trim() ? cause.trim().slice(0, 64) : 'damage';
  lastDamage = { amount: applied, cause: label, at: Date.now() };
  renderVitals(true);
  if (health <= 0) enterDeath(label);
  else if (MP && !applyingRemote) MP.syncNow();
  return { ok: true, applied, health, dead: playerDead };
}

// Enter the death state: freeze/fade into the death screen, drop any open
// gameplay dialog or build preview without trying to re-lock the pointer, and
// tell the room. The client-owned health is zero from here until respawn.
function enterDeath(cause) {
  if (playerDead) return;
  playerDead = true;
  health = 0;
  deathCause = typeof cause === 'string' && cause.trim() ? cause.trim().slice(0, 64) : 'damage';
  for (const k in keys) keys[k] = false;
  altHeld = false; altSnapT = 0; playerSprinting = false;
  ladderLaunch = false; ladderJumpLatch = false; ladderJumpTicks = 0;
  primaryHeld = false;
  if (BOW.drawing || BOW.rmbHeld) releaseBowDraw();
  furnaceHold = null;
  if (drag) { endDragVisuals(); drag = null; }
  if (BUILD.radialOpen) closeRadial(false, false);
  if (BUILD.mode === 'build') exitBuildMode();
  if (furnaceRadialOpen) closeFurnaceRadial(false);
  if (furnaceOpen) closeFurnace(false);
  if (backpackOpen) closeBackpack(false);
  if (invOpen) toggleInventory(false, false);
  if (chatOpen) closeChat(false);
  if (optionsOpen) closeOptions(false);
  setSoftLock(false);
  if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  locked = false;
  if (deathMessageEl) deathMessageEl.textContent = deathMessageFor(deathCause);
  document.body.classList.add('player-dead');
  if (deathEl) { deathEl.classList.add('open'); deathEl.setAttribute('aria-hidden', 'false'); }
  renderVitals();
  syncOverlay();
  try { if (respawnBtn) respawnBtn.focus({ preventScroll: true }); } catch (e) { /* older browsers */ }
  // Leave the fallen body as individual physical limbs and turn every item
  // stack in the inventory (including the hotbar) into a lootable backpack.
  spawnOwnCorpse();
  const carried = inv.map((s) => s ? { id: s.id, count: s.count } : null);
  if (MP && !applyingRemote) {
    MP.syncNow(); // server must see health 0 before accepting the death record
    if (MP.online) {
      MP.publishDeath(carried);
    } else if (carried.some(Boolean)) {
      const now = Date.now();
      upsertBackpack({ uid: 'local:bp' + now, owner: 'local', ownerName: MP.name || 'Wanderer',
        x: pos.x, y: pos.y, z: pos.z, yaw, items: carried, createdAt: now, expiresAt: now + BACKPACK_LIFETIME_MS });
    }
  }
}

// Respawn is a fresh start at the island spawn: full health/hunger/water,
// zeroed velocity and the original facing direction. The death screen's button
// click is a user gesture, so requestLock() can immediately hide the cursor
// and return straight to camera control.
function respawnPlayer() {
  if (!playerDead) return false;
  playerDead = false;
  health = MAX_HEALTH; hunger = MAX_HUNGER; waterLevel = MAX_WATER;
  lastDamage = null; deathCause = '';
  document.body.classList.remove('player-dead');
  if (deathEl) { deathEl.classList.remove('open'); deathEl.setAttribute('aria-hidden', 'true'); }
  try { if (respawnBtn) respawnBtn.blur(); } catch (e) { /* ignore */ }
  if (vitalEls.health) vitalEls.health.root.classList.remove('hit');
  for (const k in keys) keys[k] = false;
  altHeld = false; altSnapT = 0; playerSprinting = false;
  ladderLaunch = false; ladderJumpLatch = false; ladderJumpTicks = 0; primaryHeld = false; furnaceHold = null;
  const [sx, , sz] = SPAWN;
  pos.set(sx, sampleTerrain(sx, sz), sz); vel.set(0, 0, 0);
  onGround = true; landPause = 0;
  yaw = Math.atan2(sx - cabin.x, sz - cabin.z); headYaw = yaw; pitch = 0;
  // A respawn is a fresh character, not the old backpack: replace EVERY
  // inventory slot (upper grid + hotbar) with fresh copies of the spawn
  // defaults, discard any drawn/chambered bow state and put the axe back in
  // hand. The death backpack stays in the world for other players to loot.
  const freshInventory = makeDefaultInventory();
  for (let i = 0; i < inv.length; i++) inv[i] = freshInventory[i];
  BOW.chambered = 0; BOW.drawing = false; BOW.ready = false; BOW.rmbHeld = false; BOW.drawT = 0; BOW.returnT = 0;
  if (vmBowArrow) vmBowArrow.visible = false;
  selected = 0;
  renderSlots();
  selectHotbar(0);
  renderVitals();
  if (MP && !applyingRemote) {
    // Health on the server only moves down from owner reports (or up through
    // this explicit respawn op), so a death screen click cannot be raced by a
    // stale ready-to-respawn state packet.
    MP.notifyRespawn();
    MP.syncNow();
  }
  if (started) requestLock();
  syncOverlay();
  return true;
}

if (respawnBtn) respawnBtn.addEventListener('click', (e) => {
  e.preventDefault();
  e.stopPropagation();
  respawnPlayer();
});
renderVitals();

// Browsers reject pointer-lock requests made from an Escape keydown, which is
// why closing the options menu with Escape used to leave a free cursor. The
// soft lock above keeps looking/moving immediately; these trusted events try
// to upgrade to real pointer lock as soon as the browser permits it. Escape
// itself is excluded on keydown (it belongs to the dialog toggle), but its
// keyup is a harmless extra chance to acquire the lock.
window.addEventListener('keydown', (e) => {
  if (!softLocked || locked || e.code === 'Escape') return;
  if (optionsOpen || invOpen || furnaceOpen || furnaceRadialOpen || backpackOpen || BUILD.radialOpen) return;
  requestLock();
}, true);
window.addEventListener('keyup', (e) => {
  if (e.code !== 'Escape' || !softLocked || locked) return;
  if (optionsOpen || invOpen || furnaceOpen || furnaceRadialOpen || backpackOpen || BUILD.radialOpen) return;
  requestLock();
}, true);
window.addEventListener('pointerdown', (e) => {
  if (!softLocked || locked) return;
  if (optionsOpen || invOpen || furnaceOpen || furnaceRadialOpen || backpackOpen || BUILD.radialOpen) return;
  requestLock();
}, true);

// ---- Escape options menu ------------------------------------------------
// FOV is live: every slider input updates the camera projection immediately.
// The range/limit lives in the HTML (min70 max90) and is clamped here too.
function applyFov(value) {
  const fov = THREE.MathUtils.clamp(Number(value), 70, 90);
  if (!Number.isFinite(fov)) return;
  camera.fov = fov;
  camera.updateProjectionMatrix();
  if (fovSliderEl) fovSliderEl.value = String(fov);
  if (fovValueEl) fovValueEl.textContent = Math.round(fov) + 'Â°';
}

function openOptions() {
  if (playerDead || optionsOpen || invOpen || backpackOpen || BUILD.mode === 'build' || chatOpen) return;
  setSoftLock(false);
  optionsOpen = true;
  optionsEl.classList.add('open');
  // Releasing lock hands control to the real cursor so the slider can be
  // dragged. Do not leave a movement key latched while the dialog is up.
  for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space']) keys[k] = false;
  applyFov(camera.fov);
  if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  locked = false;
  syncOverlay();
  try { fovSliderEl.focus({ preventScroll: true }); } catch (e) { /* older browsers */ }
}

function closeOptions(relock = true) {
  if (!optionsOpen) return;
  optionsOpen = false;
  optionsEl.classList.remove('open');
  try { fovSliderEl.blur(); } catch (e) { /* ignore */ }
  if (relock && !invOpen && !backpackOpen && !BUILD.radialOpen) requestLock();
  syncOverlay();
}

fovSliderEl.addEventListener('input', () => applyFov(fovSliderEl.value));
fovSliderEl.addEventListener('change', () => applyFov(fovSliderEl.value));
applyFov(camera.fov);

function toggleInventory(open, relock = true) {
  const want = open !== undefined ? open : !invOpen;
  if (want === invOpen) return;
  invOpen = want;
  upperEl.classList.toggle('open', invOpen);
  titleEl.classList.toggle('open', invOpen);
  if (invOpen) {
    setSoftLock(false);
    if (document.exitPointerLock) document.exitPointerLock();
  } else {
    if (relock) requestLock();
    target = null;
    pickupEl.style.display = 'none';
  }
  syncOverlay();
}

document.addEventListener('keydown', (e) => {
  if (playerDead) return; // death screen owns input; its focused RESPAWN button handles Enter/Space
  if (optionsOpen) {
    if (e.code === 'Escape') { e.preventDefault(); closeOptions(); }
    else if (e.code === 'Tab' || e.code === 'Space') e.preventDefault();
    return; // dialog owns keyboard input; gameplay hotkeys are inactive
  }
  if (chatOpen) {
    // The focused #chat-input receives ordinary typed characters. Only the
    // chat controls are handled here; the game hotbar/movement stay inert.
    if (e.isComposing || e.keyCode === 229) return; // IME composition owns Enter
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      e.preventDefault();
      if (!e.repeat) sendChatMessage();
    } else if (e.code === 'Tab' || e.code === 'Escape') {
      e.preventDefault();
      if (!e.repeat) closeChat();
    }
    return;
  }
  if (furnaceOpen) {
    // Tab is the furnace workbench's close/cancel key and must win over the
    // normal hotbar inventory toggle below. E/Esc remain accepted recovery
    // keys for existing habits. closeFurnace() requests pointer lock again,
    // so closing with Tab returns straight to hidden-cursor camera control
    // instead of leaving a free cursor that needs a click to recapture.
    if ((e.code === 'Tab' || e.code === 'Escape' || e.code === 'KeyE') && !e.repeat) closeFurnace();
    e.preventDefault();
    return;
  }
  if (backpackOpen) {
    // A looted backpack uses the same close conventions as the workbench:
    // Tab/E/Escape discard any drag and return straight to camera control.
    if ((e.code === 'Tab' || e.code === 'Escape' || e.code === 'KeyE') && !e.repeat) closeBackpack();
    e.preventDefault();
    return;
  }
  if (furnaceRadialOpen) {
    if (e.code === 'Escape') { closeFurnaceRadial(); furnaceHold = null; }
    e.preventDefault(); return;
  }
  if (e.code === 'Tab') {
    e.preventDefault();
    if (!e.repeat && (locked || softLocked || invOpen)) toggleInventory();
    return;
  }
  if (e.code === 'KeyT' && !e.repeat) {
    if (!invOpen && hasPointerControl()) { e.preventDefault(); openChat(); }
    return;
  }
  if (e.code === 'Escape') {
    if (invOpen) { toggleInventory(false); return; }
    // In build mode the build-system handler below consumes Esc to leave the
    // build first; otherwise Esc is the options-menu toggle.
    if (BUILD.mode !== 'build') { e.preventDefault(); openOptions(); }
    return;
  }
  if (e.code === 'KeyE') {
    // Existing dropped-item pickup keeps priority; otherwise E operates a
    // door the player is looking at, or begins the tap/hold gesture on a
    // clay furnace (tap = GUI, hold = two-option radial).
    if (!invOpen && (locked || softLocked)) {
      if (!tryPickup() && !tryToggleDoor()) {
        const backpack = !e.repeat ? backpackUnderCrosshair() : null;
        if (backpack) { openBackpack(backpack); return; }
        const furn = !e.repeat ? furnaceUnderCrosshair() : null;
        if (furn && !furnaceHold) furnaceHold = { rec: furn, t: 0, active: false, down: true };
      }
    }
    return;
  }
  const m = /^Digit([1-6])$/.exec(e.code);
  if (m) selectHotbar(Number(m[1]) - 1);
});

renderer.domElement.addEventListener('mousedown', (e) => {
  if (playerDead || furnaceOpen || furnaceRadialOpen || backpackOpen || chatOpen) return; // death/dialogs own the pointer
  // Clicking the world with the inventory open closes it.
  if (invOpen && e.button === 0) { toggleInventory(false); return; }
  // After the one-time start title is gone, losing the pointer lock (for
  // example after alt-tabbing) must not strand the player without input.
  // A normal click on the game view simply recaptures the mouse; it does not
  // swing/place/fire on that click. The radial menu is its own unlocked mode.
  if (!locked && !BUILD.radialOpen) {
    if (e.button === 0) requestLock();
    return;
  }
  // In build mode the build handler owns the left button (place a piece).
  if (BUILD.mode === 'build') return;
  if (e.button === 0) {
    if (vmId === 'bow') tryFireBow(); // only fires when RMB holds a fully drawn bow
    else if (ITEMS[vmId] && ITEMS[vmId].category === 'deployable') tryPlaceDeployable();
    else if (SWING_CFG[vmId]) {
      primaryHeld = true; // holding LMB keeps swinging axe/pickaxe at its cadence
      startSwing();
    }
  } else if (e.button === 2) {
    startBowDraw();
  }
});

// ---- Viewmodel: the held item, rendered as a child of the camera ----
scene.add(camera); // required so the camera's children (the viewmodel) render
const vmGroup = new THREE.Group();
camera.add(vmGroup);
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
// zero up to Â±max at the 90Â°/s reference; faster turns clamp at the maximum.
// Vertical pitch gets the matching opposite-direction Y response. Both the
// measured angular velocity and the offset are low-pass filtered so a quick
// turn ramps in smoothly and the item eases back to its default pose on stop.
const VM_LOOK = {
  ref: Math.PI / 2,      // 90 degrees per second = full reference sway
  maxX: 0.075,           // camera-local metres at 90Â°/s (moving right => -X)
  maxY: 0.045,           // camera-local metres for pitch at 90Â°/s
  velTau: 0.035,         // seconds: angular-velocity smoothing
  offsetTau: 0.05,       // seconds: viewmodel sway easing
  maxMeasured: Math.PI * 4, // ignore absurd single-frame teleport spikes beyond 720Â°/s
  yawVel: 0, pitchVel: 0, rawYawVel: 0, rawPitchVel: 0,
  targetX: 0, targetY: 0, x: 0, y: 0,
  prevYaw: null, prevPitch: null,
};
// Per-item viewmodel poses. The axe keeps its original constants above; the
// bow rests low across the bottom-right like bow-resting.png, then raises and
// cants diagonally into the drawn pose inspired by bow-aiming.png.
// Task 6: the resting carry pose sits slightly lower on screen (Y lowered
// from -0.215 to -0.25, about 31 px down at the default FOV). Aim/start poses
// are unchanged.
const VM_BOW_REST = { p: [0.25, -0.25, -0.56], r: [0.16, -0.30, -1.12] };
const VM_BOW_START = { p: [0.34, -0.78, -0.42], r: [0.05, -0.35, -1.08] };
const VM_BOW_AIM = { p: [0.065, -0.235, -0.56], r: [0.10, -0.12, -0.52] };
const BOW_AIM_TIP_Z = 1.0; // camera-local aim tip: straight through screen centre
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
      // Solid multi-part models (logs, rolled blueprint, lit ore chunks) keep
      // their depth buffer so near parts correctly occlude far parts. The old
      // flat/unlit tool meshes keep the original always-on-top treatment.
      const keepDepth = o.userData.vmDepthTest === true;
      o.material.depthTest = keepDepth;
      o.material.depthWrite = keepDepth;
      o.renderOrder = baseOrder + (o.userData.vmOrder || 0);
    }
  });
}

// Camera-local position of the string nock at the full-draw aim pose. The
// nocked-arrow overlay is sized so its point lands exactly at screen centre
// when the bow reaches this pose.
function bowAimNockCameraLocal() {
  const q = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(VM_BOW_AIM.r[0], VM_BOW_AIM.r[1], VM_BOW_AIM.r[2], 'XYZ'));
  return new THREE.Vector3(0.040, 0, 0.325).applyQuaternion(q).add(new THREE.Vector3(VM_BOW_AIM.p[0], VM_BOW_AIM.p[1], VM_BOW_AIM.p[2]));
}

function equipViewmodel(id) {
  if (id === vmId) return;
  if (vmId === 'bow' && id !== 'bow') {
    // Holstering the bow cancels the pull; a chambered arrow stays in the
    // imaginary size-one magazine until it is actually fired.
    BOW.drawing = false; BOW.drawT = 0; BOW.ready = false; BOW.rmbHeld = false;
  }
  if (id === 'bow') BOW.returnT = 0; // a freshly equipped bow raises from its normal start pose
  vmId = id;
  if (vmMesh) { vmGroup.remove(vmMesh); vmMesh = null; }
  if (vmBowArrow) vmBowArrow.visible = false;
  if (!id || (id !== 'axe' && id !== 'bow' && id !== 'pickaxe' && !ITEM_VIEWMODEL_BUILDERS[id])) { vmGroup.visible = false; return; }
  if (id === 'axe') {
    vmMesh = buildAxeMesh(0.187);
  } else if (id === 'pickaxe') {
    vmMesh = buildPickaxeMesh(0.187);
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
  } else {
    const def = ITEM_VIEWMODEL_BUILDERS[id];
    if (def.kind === 'resource') vmMesh = buildResourceItemMesh(id, def.scale);
    else if (def.kind === 'wood') vmMesh = buildWoodBundleMesh(def.scale);
    else if (def.kind === 'blueprint') vmMesh = buildBlueprintMesh(def.scale);
    else if (def.kind === 'furnace') vmMesh = buildFurnaceModel({ scale: def.scale }).root;
  }
  prepareViewmodelObj(vmMesh, 10);
  vmGroup.add(vmMesh);
  vmGroup.visible = true;
  vmT = 0; // play the raise-into-view animation
}

function updateViewmodel(dt) {
  // Track/decay the sway state even while a non-model item (e.g. the building
  // plan) is equipped, so switching back to the axe never resumes stale lag.
  updateViewmodelLookSway(dt);
  updateViewmodelSway(dt);
  if (!vmMesh) return;
  const isBow = vmId === 'bow';
  const customPose = ITEM_VIEWMODEL_POSES[vmId];
  const rest = isBow ? VM_BOW_REST : customPose ? customPose.rest : VM_REST;
  const start = isBow ? VM_BOW_START : customPose ? (customPose.start || VM_START) : VM_START;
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
        const nockCam = bowData.nockLocal.clone().applyQuaternion(vmGroup.quaternion).add(vmGroup.position);
        const aimTip = new THREE.Vector3(0, 0, -BOW_AIM_TIP_Z);
        const dir = aimTip.clone().sub(nockCam);
        if (dir.lengthSq() < 1e-10) dir.set(0, 0, -1);
        dir.normalize();
        const arrowLen = vmBowArrow.scale.x * 1.1;
        vmBowArrow.position.copy(nockCam).addScaledVector(dir, arrowLen * 0.5);
        vmBowArrow.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir);
      }
    }
  }
  vmGroup.scale.set(1, 1, 1);
  if (swingT >= 0 && SWING_ANIM[swingTool]) {
    // Task 6: the whole held tool lunges from the right through screen centre
    // with its head right on the crosshair at the hit frame (see swingPose).
    const pose = swingPose(swingTool, THREE.MathUtils.clamp(swingT, 0, 1));
    vmGroup.position.set(pose.p[0], pose.p[1], pose.p[2]);
    vmGroup.rotation.set(pose.r[0], pose.r[1], pose.r[2]);
    vmGroup.scale.set(pose.s[0], pose.s[1], pose.s[2]);
  }
  vmGroup.position.x += VM_SWAY.offset.x + VM_LOOK.x;
  vmGroup.position.y += VM_SWAY.offset.y + VM_LOOK.y;
  vmGroup.position.z += VM_SWAY.offset.z;
  vmGroup.rotation.x += VM_SWAY.offset.rx;
  vmGroup.rotation.y += VM_SWAY.offset.ry;
  vmGroup.rotation.z += VM_SWAY.offset.rz;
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
selectHotbar(0);

// ---- Drag & drop ----
let drag = null; // { slot }
let dragOverEl = null;

function startDrag(slot) {
  drag = { slot };
  slotEls[slot].classList.add('drag-src');
  ghostEl.style.backgroundImage = 'url("' + ITEMS[inv[slot].id].iconUrl + '")';
  ghostEl.style.display = 'block';
}

function endDragVisuals() {
  for (const el of slotEls) el.classList.remove('drag-src', 'drag-over');
  for (const el of document.querySelectorAll('.furnace-slot')) el.classList.remove('drag-src', 'drag-over', 'accepts', 'reject');
  for (const el of document.querySelectorAll('.backpack-slot')) el.classList.remove('drag-src', 'drag-over');
  ghostEl.style.display = 'none';
  dragOverEl = null;
}

document.addEventListener('mousemove', (e) => {
  if (!drag) return;
  ghostEl.style.left = e.clientX + 'px';
  ghostEl.style.top = e.clientY + 'px';
  const under = document.elementFromPoint(e.clientX, e.clientY);
  const fEl = under && under.closest ? under.closest('[data-furnace-slot]') : null;
  const bEl = under && under.closest ? under.closest('[data-backpack-slot]') : null;
  const el = fEl || bEl || (under && under.closest ? under.closest('[data-slot]') : null);
  if (el !== dragOverEl) {
    if (dragOverEl) dragOverEl.classList.remove('drag-over');
    dragOverEl = el;
    if (el) {
      el.classList.add('drag-over');
      // While carrying an inventory item over the furnace, hint which slots
      // accept it. Output slots are take-only and always reject deposits.
      if (fEl && !drag.furnace) {
        const src = inv[drag.slot];
        for (const fs of document.querySelectorAll('.furnace-slot')) {
          const ok = src && furnaceSlotAccepts(fs.dataset.furnaceSlot, src.id);
          fs.classList.toggle('accepts', !!ok); fs.classList.toggle('reject', !ok);
        }
      }
    }
  }
});

document.addEventListener('mouseup', (e) => {
  if (!drag) return;
  const src = drag;
  const under = document.elementFromPoint(e.clientX, e.clientY);
  const fEl = under && under.closest ? under.closest('[data-furnace-slot]') : null;
  const bEl = under && under.closest ? under.closest('[data-backpack-slot]') : null;
  const el = under && under.closest ? under.closest('[data-slot]') : null;
  endDragVisuals();
  drag = null;
  if (src.furnace) {
    // Dragging out of a furnace: fuel/ore stacks return to inventory, and
    // finished output stacks are collected the same way. A furnace slot can
    // never be dropped into another furnace slot (no input shuffling).
    if (el) withdrawFurnaceStack(src, Number(el.dataset.slot));
    return;
  }
  if (src.backpack) {
    if (el) withdrawBackpackToInventory(src.backpack, src.slot, Number(el.dataset.slot));
    return;
  }
  const srcSlot = src.slot;
  if (fEl) {
    depositInventorySlotToFurnace(srcSlot, fEl);
    return;
  }
  if (bEl && backpackOpen && backpackOpenRec) {
    depositInventorySlotToBackpack(srcSlot, backpackOpenRec, Number(bEl.dataset.backpackSlot));
    return;
  }
  if (el) {
    const j = Number(el.dataset.slot);
    if (j !== srcSlot && inv[j] !== undefined) {
      const tmp = inv[j];
      inv[j] = inv[srcSlot];
      inv[srcSlot] = tmp;
      renderSlots();
    }
  } else {
    throwItem(srcSlot);
  }
});

// March the camera ray through the height field instead of raycasting the
// terrain mesh: sampleTerrain is a few array lookups, so ~1600 samples cost
// far less than three.js testing every triangle of the 320x320 grid.
function screenToGround(clientX, clientY) {
  const ndc = new THREE.Vector2(
    (clientX / window.innerWidth) * 2 - 1,
    -(clientY / window.innerHeight) * 2 + 1
  );
  const raycaster = new THREE.Raycaster();
  // setFromCamera reads camera.matrixWorld as-is, but the renderer only
  // refreshes it at the end of the frame â€” without this, a camera moved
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
  // Looking at the sky or past the world edge: drop a couple of meters ahead.
  const f = new THREE.Vector3();
  camera.getWorldDirection(f);
  const p = camera.position.clone().addScaledVector(f, 2.5);
  p.x = THREE.MathUtils.clamp(p.x, -lim, lim);
  p.z = THREE.MathUtils.clamp(p.z, -lim, lim);
  p.y = groundAt(p.x, p.z);
  return p;
}

// ============================================================
// ---------------- Building system ----------------
// ============================================================
// Eight piece types build on a shared 3 m module: foundations are placed
// freely at the aim point (equilateral triangles get the same side length as
// the square foundation), while walls, floors and stairs attach to the edges
// of whichever foundation they belong to. Foundations set the build's shared
// floor level. Everything is kept in BUILD (declared near the player state) so
// hotbar hooks can branch on it at load without a temporal dead zone.
const BUILD_CELL = 3;          // grid pitch in metres
const BUILD_REACH = 8;         // how far the player may aim to place
const SNAP_JOIN2 = 2.25;       // (1.5 m)^2: aim within this of a mirrored centre snaps the join
const MAX_PIECES = 500;        // hard cap, toast when hit
const WALL_T = 0.25;           // wall thickness
const WALL_H = 3;              // wall height
// Wall tops are landings, not just blockers. A wall is only 0.25 m thick while
// the walking body is 1.2 m wide, so allow the feet to be supported a little
// outside the narrow cap (0.33 m each side). This is what makes hopping from
// a stair ledge at half wall height up onto the adjacent wall reasonably easy.
const WALL_TOP_MARGIN = PLAYER_RADIUS * 0.55;
const FOUND_RISE = 0.3;        // foundation top = max terrain + this (<= step-over)
const FLOOR_T = 0.2;           // floor slab thickness
const DOOR_W = 1.5;            // doorway opening width. The brief says 1.0 m, but
const DOOR_H = 2.1;            // a 1.2 m-wide player + 0.6 m radius cannot fit a
                               // 1.0 m gap; 1.5 m leaves ~0.15 m per side.
const WIN_W = 1.2, WIN_H = 1.2, WIN_SILL = 1.0;
const ST_W = 1.2;              // stair width
const ST_TREAD = 0.5;          // stair tread depth per step
const ST_RISE_MAX = 0.5;       // max riser height (walkable step)
// L/U ladders mirror the reference photos: treads on 45Â° stringers (tread
// depth = riser height), nine risers per flight over the full wall height.
const LADDER_RISERS = 18;      // ladder riser count, 9 per flight
const MAX_SLOPE = 0.9;         // steeper ground never takes the shared level
const MAX_ABOVE_GROUND = 1.5;  // a snapped top this far above the ground is a
                               // pillar, not a foundation â€” refuse the placement
const FOUND_SINK = 0.6;        // how far the slab buries under its lowest point

// Shared palette (same colours as the cabin, fog-capped like every other mat).
const buildMatStone = new THREE.MeshStandardMaterial({ color: 0x7d7a72, roughness: 1 });
const buildMatPlank = new THREE.MeshStandardMaterial({ color: 0x9a7b52, roughness: 1 });
const buildMatPlankD = new THREE.MeshStandardMaterial({ color: 0x8a6d47, roughness: 1 });
const buildMatGlass = new THREE.MeshStandardMaterial({
  color: 0xbfd8e8, transparent: true, opacity: 0.32, roughness: 0.1, metalness: 0,
});
// Detail palette in the same hand-built style as the door: warm alternating
// boards, dark timber framing, pale stone trim, black iron nails and brass caps.
const buildMatPlankL = new THREE.MeshStandardMaterial({ color: 0xb2905f, roughness: 0.95 });
const buildMatPlankR = new THREE.MeshStandardMaterial({ color: 0xa07d50, roughness: 0.96 });
const buildMatTimber = new THREE.MeshStandardMaterial({ color: 0x5d4229, roughness: 0.95 });
const buildMatTimberL = new THREE.MeshStandardMaterial({ color: 0x795736, roughness: 0.95 });
const buildMatStoneL = new THREE.MeshStandardMaterial({ color: 0xa29d92, roughness: 1 });
const buildMatStoneD = new THREE.MeshStandardMaterial({ color: 0x625f59, roughness: 1 });
const buildMatMortar = new THREE.MeshStandardMaterial({ color: 0x46423c, roughness: 1 });
const buildMatIronD = new THREE.MeshStandardMaterial({ color: 0x333940, roughness: 0.55, metalness: 0.55 });
const buildMatBrassD = new THREE.MeshStandardMaterial({ color: 0xcda14b, roughness: 0.4, metalness: 0.6 });
for (const m of [buildMatStone, buildMatPlank, buildMatPlankD, buildMatGlass, buildMatPlankL, buildMatPlankR, buildMatTimber, buildMatTimberL, buildMatStoneL, buildMatStoneD, buildMatMortar, buildMatIronD, buildMatBrassD]) capFog(m);

// Ghost preview material: recoloured green/red per frame from validity.
const buildGhostMat = new THREE.MeshBasicMaterial({
  color: 0x3dff88, transparent: true, opacity: 0.5, depthWrite: false,
});

const buildGroup = new THREE.Group();
scene.add(buildGroup);

const unitBox = new THREE.BoxGeometry(1, 1, 1);
// Shared small geometry + helpers for the decorative building-piece meshes.
// Details live in a child group so the original structural meshes (which the
// collision, floor, stair and ghost probes rely on) remain untouched.
const buildRivetGeo = new THREE.IcosahedronGeometry(1, 0);
function addBuildDetail(group, x, y, z, ry) {
  const det = new THREE.Group();
  det.name = 'build-detail';
  det.position.set(x || 0, y || 0, z || 0);
  if (ry) det.rotation.y = ry;
  group.add(det);
  group.userData.buildDetail = det;
  return det;
}
function bdBox(parent, w, h, d, x, y, z, mat, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(unitBox, mat);
  m.scale.set(w, h, d); m.position.set(x, y, z);
  if (rx) m.rotation.x = rx; if (ry) m.rotation.y = ry; if (rz) m.rotation.z = rz;
  m.userData.buildDetail = true;
  parent.add(m); return m;
}
function bdRivet(parent, x, y, z, sx, sy, sz, mat = buildMatIronD, ry = 0) {
  const m = new THREE.Mesh(buildRivetGeo, mat);
  m.position.set(x, y, z); m.scale.set(sx, sy, sz); if (ry) m.rotation.y = ry;
  m.userData.buildDetail = true;
  parent.add(m); return m;
}
// Fill a rectangular wall bay with alternating vertical boards (detail local).
function bdBoardPanel(parent, x0, x1, y0, y1, z, mats, boards) {
  const n = boards || Math.max(1, Math.round((x1 - x0) / 0.47));
  const gap = 0.014, w = ((x1 - x0) - gap * (n - 1)) / n;
  for (let i = 0; i < n; i++) {
    const cx = x0 + w / 2 + i * (w + gap);
    bdBox(parent, w, y1 - y0, 0.012, cx, (y0 + y1) / 2, z, mats[i % mats.length]);
  }
}

// Equilateral triangle footprint: side length equals BUILD_CELL, the same as
// the square foundation, so tiles sit flush side by side. Vertices lie on a
// circle of radius s/âˆš3 around the centroid. Foundations carry a continuous
// yaw (not fixed grid steps): the preview rotates with the camera so a
// triangle always points away from the player and a square stays aligned with
// the view.
const TRI_R = BUILD_CELL / Math.sqrt(3);
function triLocalPoly(yaw) {
  const pts = [];
  for (let k = 0; k < 3; k++) {
    const a = Math.PI / 2 + k * (Math.PI * 2 / 3) + yaw;
    pts.push([TRI_R * Math.cos(a), TRI_R * Math.sin(a)]);
  }
  return pts;
}

// Build a closed prism (y 0..1) over a CCW XZ polygon. Non-indexed so the
// faces stay flat-shaded; winding chosen so caps/sides face outward.
function triPrismGeometry(pts) {
  const pos = [];
  const P = (k) => pts[k];
  const y0 = 0, y1 = 1;
  pos.push(P(0)[0], y0, P(0)[1], P(1)[0], y0, P(1)[1], P(2)[0], y0, P(2)[1]); // bottom
  pos.push(P(0)[0], y1, P(0)[1], P(2)[0], y1, P(2)[1], P(1)[0], y1, P(1)[1]); // top
  for (let k = 0; k < 3; k++) {
    const a = P(k), b = P((k + 1) % 3);
    pos.push(a[0], y0, a[1], b[0], y1, b[1], b[0], y0, b[1]);
    pos.push(a[0], y0, a[1], a[0], y1, a[1], b[0], y1, b[1]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

// Cached yaw-0 triangle prism: yaw is applied through mesh rotation so the
// ghost never rebuilds geometry as the camera turns.
const TRI_GEO = triPrismGeometry(triLocalPoly(0));

// ---- small geometry helpers ------------------------------------------
function polyCentroid(poly) {
  let x = 0, z = 0;
  for (const p of poly) { x += p[0]; z += p[1]; }
  return [x / poly.length, z / poly.length];
}

// World footprint of a foundation centred at (x, z), rotated by a continuous
// yaw. Square edge normals sit at -yaw + 90Â° steps; triangle edge normals at
// yaw + 30Â° + 120Â° steps.
function foundationPoly(type, x, z, yaw) {
  if (type === 'foundation_sq') {
    const h = BUILD_CELL / 2;
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    return [[-h, -h], [h, -h], [h, h], [-h, h]].map(([lx, lz]) =>
      [x + lx * cs + lz * sn, z - lx * sn + lz * cs]);
  }
  return triLocalPoly(yaw).map(([lx, lz]) => [x + lx, z + lz]);
}

function angleGap(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d < 0) d += Math.PI * 2;
  return Math.min(d, Math.PI * 2 - d);
}

// The yaw a foundation of this type takes when it joins an edge whose outward
// normal is `target`: it has to present the opposite normal across the shared
// edge, and of the orientations that do, the one closest to the neighbour's
// own yaw is chosen so a join keeps looking like what already stands there.
function snapYaw(type, target, nearYaw) {
  const raw = (type === 'foundation_sq' || type === 'floor_sq')
    ? [-target, Math.PI / 2 - target, Math.PI - target, -Math.PI / 2 - target]
    : [target - Math.PI / 6, target - Math.PI / 6 - Math.PI * 2 / 3, target - Math.PI / 6 + Math.PI * 2 / 3];
  let best = raw[0], bestGap = angleGap(best, nearYaw);
  for (const y of raw.slice(1)) {
    const g = angleGap(y, nearYaw);
    if (g < bestGap) { best = y; bestGap = g; }
  }
  return best;
}

// Horizontal view direction as an (x, z) angle: foundation previews rotate
// with it so their orientation is constant relative to the camera.
function viewYaw() {
  const f = new THREE.Vector3();
  camera.getWorldDirection(f);
  return Math.atan2(f.z, f.x);
}

// Per-edge socket data: midpoint, outward normal, and the yaw that lays a
// wall's 3 m length along the edge (stairs run downhill along local +Z).
function polyEdges(poly) {
  const out = [];
  for (let k = 0; k < poly.length; k++) {
    const a = poly[k], b = poly[(k + 1) % poly.length];
    const ex = b[0] - a[0], ez = b[1] - a[1];
    const len = Math.hypot(ex, ez) || 1;
    const n = [ez / len, -ex / len];
    out.push({
      mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
      n,
      wallYaw: Math.atan2(-ez, ex),
      stairYaw: Math.atan2(n[0], n[1]),
    });
  }
  return out;
}

// Sample the terrain under a footprint (vertices + centroid + edge mids).
function terrainUnder(poly) {
  let mn = Infinity, mx = -Infinity, slope = 0;
  const pts = poly.slice();
  pts.push(polyCentroid(poly));
  for (let k = 0; k < poly.length; k++) {
    const a = poly[k], b = poly[(k + 1) % poly.length];
    pts.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
  }
  const e = 0.5;
  for (const [x, z] of pts) {
    const h = sampleTerrain(x, z);
    if (h < mn) mn = h;
    if (h > mx) mx = h;
    const gx = (sampleTerrain(x + e, z) - sampleTerrain(x - e, z)) / (2 * e);
    const gz = (sampleTerrain(x, z + e) - sampleTerrain(x, z - e)) / (2 * e);
    const s = Math.hypot(gx, gz);
    if (s > slope) slope = s;
  }
  return { min: mn, max: mx, slope };
}

// Convex-polygon overlap via the separating axis theorem, returning true only
// for real interpenetration (touching neighbours stay allowed).
function polysOverlap(A, B) {
  const EPS = 1e-3;
  let minPen = Infinity;
  for (const poly of [A, B]) {
    for (let k = 0; k < poly.length; k++) {
      const a = poly[k], b = poly[(k + 1) % poly.length];
      const ex = b[0] - a[0], ez = b[1] - a[1];
      const nl = Math.hypot(ex, ez) || 1;
      const nx = ez / nl, nz = -ex / nl;
      let minA = Infinity, maxA = -Infinity, minB = Infinity, maxB = -Infinity;
      for (const p of A) { const d = p[0] * nx + p[1] * nz; if (d < minA) minA = d; if (d > maxA) maxA = d; }
      for (const p of B) { const d = p[0] * nx + p[1] * nz; if (d < minB) minB = d; if (d > maxB) maxB = d; }
      if (maxA < minB - EPS || maxB < minA - EPS) return false; // separated here
      minPen = Math.min(minPen, Math.min(maxA, maxB) - Math.max(minA, minB));
    }
  }
  return minPen > EPS;
}

// Clipped intersection area of two convex polygons (Sutherland-Hodgman).
// Walls on rotated foundation edges are no longer axis-aligned, so a bounding
// box would overstate a corner joint; the true area separates carpentry
// contact (a few square centimetres) from a real crossing.
function clipHalfPlane(poly, a, b) {
  const out = [];
  const ex = b[0] - a[0], ez = b[1] - a[1];
  const side = (p) => ex * (p[1] - a[1]) - ez * (p[0] - a[0]); // > 0 = interior side
  for (let m = 0; m < poly.length; m++) {
    const p = poly[m], q = poly[(m + 1) % poly.length];
    const sp = side(p), sq = side(q);
    if (sp >= 0) out.push(p);
    if ((sp > 0) !== (sq > 0)) {
      const dx = q[0] - p[0], dz = q[1] - p[1];
      const det = -ex * dz + dx * ez;
      if (Math.abs(det) > 1e-12) {
        const s = (-dz * (p[0] - a[0]) + dx * (p[1] - a[1])) / det;
        out.push([a[0] + s * ex, a[1] + s * ez]);
      }
    }
  }
  return out;
}
function polyAreaOverlap(A, B) {
  let poly = A;
  for (let k = 0; k < B.length; k++) {
    poly = clipHalfPlane(poly, B[k], B[(k + 1) % B.length]);
    if (!poly.length) return 0;
  }
  let s = 0;
  for (let k = 0; k < poly.length; k++) {
    const p = poly[k], q = poly[(k + 1) % poly.length];
    s += p[0] * q[1] - q[0] * p[1];
  }
  return Math.abs(s) / 2;
}

function closestOnPoly(poly, px, pz) {
  let bx = poly[0][0], bz = poly[0][1], bd = Infinity;
  for (let k = 0; k < poly.length; k++) {
    const a = poly[k], b = poly[(k + 1) % poly.length];
    const ex = b[0] - a[0], ez = b[1] - a[1];
    const l2 = (ex * ex + ez * ez) || 1;
    let t = ((px - a[0]) * ex + (pz - a[1]) * ez) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = a[0] + ex * t, qz = a[1] + ez * t;
    const d = (px - qx) * (px - qx) + (pz - qz) * (pz - qz);
    if (d < bd) { bd = d; bx = qx; bz = qz; }
  }
  return [bx, bz];
}

function pointInPoly(p, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1], xj = poly[j][0], zj = poly[j][1];
    if (((zi > p[1]) !== (zj > p[1])) && (p[0] < (xj - xi) * (p[1] - zi) / (zj - zi) + xi)) inside = !inside;
  }
  return inside;
}

// ---- collider / floor-region registration (grid + arrays stay in sync) --
function addCollider(c) {
  colliders.push(c);
  const k = Math.floor((c.z + COFF) / CELL) * GW + Math.floor((c.x + COFF) / CELL);
  (cells[k] || (cells[k] = [])).push(c);
}
function removeCollider(c) {
  const idx = colliders.indexOf(c);
  if (idx >= 0) colliders.splice(idx, 1);
  const k = Math.floor((c.z + COFF) / CELL) * GW + Math.floor((c.x + COFF) / CELL);
  const cell = cells[k];
  if (cell) { const j = cell.indexOf(c); if (j >= 0) cell.splice(j, 1); }
}
function addFloor(f) { floorRegions.push(f); }
function removeFloor(f) { const i = floorRegions.indexOf(f); if (i >= 0) floorRegions.splice(i, 1); }

// Ordered piece list = radial menu order (one wedge per entry, evenly spaced)
// and Q/wheel cycle order.
const BUILD_PIECES = [
  { id: 'foundation_sq', name: 'Square Foundation', desc: 'Every structure starts on a solid base.' },
  { id: 'foundation_tri', name: 'Triangle Foundation', desc: 'A wedge for angled corners.' },
  { id: 'wall', name: 'Wall', desc: 'Raises the walls of your build.' },
  { id: 'wall_window', name: 'Window Wall', desc: 'A wall that lets the light in.' },
  { id: 'wall_doorway', name: 'Doorway Wall', desc: 'Leaves a way through.' },
  { id: 'floor_sq', name: 'Square Floor', desc: 'Covers the ground beneath.' },
  { id: 'floor_tri', name: 'Triangle Floor', desc: 'Fills odd corners of a floor.' },
  { id: 'stairs', name: 'Stairs', desc: 'A straight flight between levels.' },
  { id: 'l_stairs', name: 'L Stairs', desc: 'Turns a corner, climbing off a floor.' },
  { id: 'u_stairs', name: 'U Stairs', desc: 'Doubles back, climbing off a floor.' },
];

// Line-art pictograms for the radial ring and its hub (48x48, stroked with
// currentColor so the ring reads red and the highlight reads white).
const PIECE_ICONS = {
  foundation_sq:
    '<path d="M24 6 L42 15 L42 34 L24 43 L6 34 L6 15 Z"/>' +
    '<path d="M6 15 L24 24 L42 15"/>' +
    '<path d="M24 24 V43"/>',
  foundation_tri:
    '<path d="M12 21 L24 11 L36 21 V41 H12 Z"/>',
  wall:
    '<path d="M14 12 H34 V42 H14 Z"/>' +
    '<path d="M14 12 L19 8 H39 L34 12"/>' +
    '<path d="M39 8 V38 L34 42"/>',
  wall_window:
    '<path d="M13 9 H35 V43 H13 Z"/>' +
    '<path d="M19 19 H29 V31 H19 Z"/>',
  wall_doorway:
    '<path d="M13 9 H35 V43 H29 V25 H19 V43 H13 Z"/>',
  floor_sq:
    '<path d="M24 12 L43 23 L24 34 L5 23 Z"/>' +
    '<path d="M5 23 V29 L24 40 L43 29 V23"/>',
  floor_tri:
    '<path d="M24 13 L43 40 H5 Z"/>' +
    '<path d="M5 40 L9 44 H39 L43 40"/>',
  stairs:
    '<path d="M8 41 H16 V33 H24 V25 H32 V17 H40 V41 Z"/>',
  l_stairs:
    '<path d="M11 9 H23 V29 H41 V41 H11 Z"/>' +
    '<path d="M11 16 H23 M11 23 H23 M29 29 V41 M35 29 V41"/>',
  u_stairs:
    '<path d="M10 9 H20 V31 H36 V9 H44 V44 H10 Z"/>' +
    '<path d="M10 16 H20 M10 23 H20 M36 16 H44 M36 23 H44"/>',
};
function pieceIcon(id) {
  return '<svg viewBox="0 0 48 48" fill="none" stroke="currentColor" ' +
    'stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round" ' +
    'aria-hidden="true">' + (PIECE_ICONS[id] || '') + '</svg>';
}
const BUILD_BY_ID = {};
for (const p of BUILD_PIECES) BUILD_BY_ID[p.id] = p;
// == BUILD CORE END ==

// ---- slot geometry helper -------------------------------------------
// Thin 3 x WALL_T rectangle centred on an edge midpoint, rotated by yaw.
function edgeRect(mx, mz, yaw) {
  const cs = Math.cos(yaw), sn = Math.sin(yaw);
  const hl = BUILD_CELL / 2, ht = WALL_T / 2;
  return [[-hl, -ht], [hl, -ht], [hl, ht], [-hl, ht]].map(([lx, lz]) =>
    [mx + lx * cs + lz * sn, mz - lx * sn + lz * cs]);
}

// ---- foundation / wall lookups --------------------------------------
function foundationById(id) {
  for (const p of BUILD.pieces)
    if (p.id === id && (p.type === 'foundation_sq' || p.type === 'foundation_tri')) return p;
  return null;
}
function pieceById(id) {
  for (const p of BUILD.pieces)
    if (p.id === id) return p;
  return null;
}
function wallsOn(f) {
  let n = 0;
  for (const p of BUILD.pieces) if (p.fid === f.id && IS_WALL(p.type)) n++;
  return n;
}
// Only walls and the plain straight-stairs piece hang off a foundation edge;
// L/U stairs seat on a support top instead and never claim an edge.
function wallOrStairOnEdge(f, e) {
  for (const p of BUILD.pieces)
    if (p.fid === f.id && p.e === e && (IS_WALL(p.type) || p.type === 'stairs')) return true;
  return false;
}

// A foundation this close to an existing one is part of that structure and
// keeps the shared build level; beyond it a foundation stands on its own
// ground (the house plan's longest foundation gap is ~4.1 m).
function nearFoundation(x, z) {
  const r2 = (1.5 * BUILD_CELL) * (1.5 * BUILD_CELL);
  for (const p of BUILD.pieces) {
    if (p.type !== 'foundation_sq' && p.type !== 'foundation_tri') continue;
    if ((p.x - x) * (p.x - x) + (p.z - z) * (p.z - z) <= r2) return true;
  }
  return false;
}

// World layout of the plain straight-stairs piece: the flight runs straight
// down the edge normal from the foundation top, one riser per step. Returns
// { treads, land, polys } with the same field shapes as stairsTopLayout.
function stairLayout(type, d) {
  const yaw = d.yaw, cs = Math.cos(yaw), sn = Math.sin(yaw);
  const [mx, mz] = d.mid;
  const hw = ST_W / 2;
  const treads = [];
  const add = (lx, lz, k, ty) => treads.push({
    x: mx + lx * cs + lz * sn, z: mz - lx * sn + lz * cs,
    yaw: ty == null ? yaw : ty, top: d.base - k * d.rise,
  });
  for (let k = 0; k < d.n; k++) add(0, (k + 0.5) * ST_TREAD, k);
  const rect = (pts) => pts.map(([lx, lz]) => [mx + lx * cs + lz * sn, mz - lx * sn + lz * cs]);
  const polys = [rect([[-hw, 0], [hw, 0], [hw, d.n * ST_TREAD], [-hw, d.n * ST_TREAD]])];
  return { treads, land: null, polys };
}

// Upward layout for the L/U pieces, which seat on top of a foundation or a
// floor instead of hanging off an edge: flight A climbs along local +Z from
// the seat, a landing pad breaks the climb, and the second flight either turns
// 90 degrees off the pad (L) or doubles back in a parallel lane beside flight
// A (U). The last tread lands at seat + WALL_H, the height the next floor
// slab sits at, and every step edge differs by one riser (<= ST_RISE_MAX) so
// the piece stays walkable. Returns { treads, land, polys, flights }: flights
// carries the stringer geometry the plank-and-rail mesh is built from.
function stairsTopLayout(type, d) {
  const yaw = d.yaw, cs = Math.cos(yaw), sn = Math.sin(yaw);
  const hw = ST_W / 2;
  const nA = Math.ceil(d.n / 2), nB = d.n - nA;
  const T = d.tread;
  const treads = [];
  const add = (lx, lz, top, ty) => treads.push({
    x: d.x + lx * cs + lz * sn, z: d.z - lx * sn + lz * cs,
    yaw: ty == null ? yaw : ty, top,
  });
  for (let k = 0; k < nA; k++) add(0, (k + 0.5) * T, d.base + (k + 1) * d.rise, yaw);
  const rect = (pts) => pts.map(([lx, lz]) =>
    [d.x + lx * cs + lz * sn, d.z - lx * sn + lz * cs]);
  const flights = [];
  // Landing pad: flush with the top tread of flight A. L's pad is one stair
  // square wide; U's pad spans both lanes so flight B steps up straight off
  // it instead of across a gap.
  const padLx = type === 'u_stairs' ? ST_W / 2 : 0;
  const padHx = type === 'u_stairs' ? ST_W : hw;
  const land = {
    x: d.x + padLx * cs + (nA * T + ST_W / 2) * sn,
    z: d.z - padLx * sn + (nA * T + ST_W / 2) * cs,
    yaw, hx: padHx, hz: hw, ox: 0, oz: 0,
    top: d.base + nA * d.rise,
  };
  const polys = [rect([[-hw, 0], [hw, 0], [hw, nA * T], [-hw, nA * T]])];
  // padLx is the pad centre offset along local +X, padHx its half-width, so
  // the pad spans padLx +/- padHx and covers both U lanes exactly.
  polys.push(rect([[padLx - padHx, nA * T], [padLx + padHx, nA * T],
                   [padLx + padHx, nA * T + ST_W], [padLx - padHx, nA * T + ST_W]]));
  // Stringer A runs a hair past both ends of flight A, top face under the
  // tread undersides.
  flights.push({
    x: d.x, z: d.z, yaw, len: nA * T + 0.5 * T, y0: d.base + d.rise - 0.09,
    y1: land.top - 0.09,
  });
  if (type === 'l_stairs') {
    // Second flight perpendicular: treads leave the pad along dirB.
    const ty = yaw + Math.PI / 2;
    const ds = Math.sin(ty), dc = Math.cos(ty);
    const lx = Math.cos(ty), lz = -Math.sin(ty); // perpendicular to dirB
    for (let j = 0; j < nB; j++) {
      const along = ST_W / 2 + (j + 0.5) * T;
      treads.push({
        x: land.x + along * ds, z: land.z + along * dc,
        yaw: ty, top: d.base + (nA + 1 + j) * d.rise,
      });
    }
    const a0 = ST_W / 2 - 0.25 * T, a1 = ST_W / 2 + nB * T + 0.25 * T;
    const yAt = (along) => d.base + (nA + 1 + (along - ST_W / 2 - 0.5 * T) / T) * d.rise - 0.09;
    flights.push({
      x: land.x + a0 * ds, z: land.z + a0 * dc, yaw: ty,
      len: a1 - a0, y0: yAt(a0), y1: yAt(a1),
    });
    polys.push([
      [land.x + a0 * ds - hw * lx, land.z + a0 * dc - hw * lz],
      [land.x + a1 * ds - hw * lx, land.z + a1 * dc - hw * lz],
      [land.x + a1 * ds + hw * lx, land.z + a1 * dc + hw * lz],
      [land.x + a0 * ds + hw * lx, land.z + a0 * dc + hw * lz],
    ]);
  } else {
    // Switchback: parallel flight one stair width out, running back toward the
    // seat so its top tread lands at the same height flight A's did.
    for (let j = 0; j < nB; j++)
      add(ST_W, (nA - 0.5 - j) * T, d.base + (nA + 1 + j) * d.rise, yaw);
    const lz0 = nA * T + 0.25 * T, lz1 = (nA - nB) * T - 0.25 * T;
    const yAt = (lz) => d.base + (nA + 1 + (nA * T - lz - 0.5 * T) / T) * d.rise - 0.09;
    // Flight B climbs back toward the seat, so its stringer starts at the low
    // (pad-side) end and runs in -Z; the mesh builder assumes +Z is the run
    // direction, hence yaw + pi.
    flights.push({
      x: d.x + ST_W * cs + lz0 * sn, z: d.z - ST_W * sn + lz0 * cs,
      yaw: yaw + Math.PI, len: lz0 - lz1, y0: yAt(lz0), y1: yAt(lz1),
    });
    polys.push(rect([[ST_W - hw, (nA - nB) * T], [ST_W + hw, (nA - nB) * T],
                     [ST_W + hw, nA * T], [ST_W - hw, nA * T]]));
  }
  // Handedness: mirror the whole generated layout horizontally across the
  // local X=0 plane (the anchor's forward/back centerline). Flight A stays on
  // the centerline, while the L turn and the U switchback now fold out toward
  // the -X side instead of +X. Reflection maps a yaw angle t to 2*yaw - t;
  // heights and the climb direction along Z are unchanged. Doing it here keeps
  // the rendered treads/stringers, their colliders, walkable floor regions and
  // footprint polygons exactly in sync.
  {
    const csM = Math.cos(yaw), snM = Math.sin(yaw);
    const flip = (x, z) => {
      const dx = x - d.x, dz = z - d.z;
      const lx = dx * csM - dz * snM;
      const lz = dx * snM + dz * csM;
      const mx = -lx;
      return [d.x + mx * csM + lz * snM, d.z - mx * snM + lz * csM];
    };
    for (const tr of treads) {
      [tr.x, tr.z] = flip(tr.x, tr.z);
      tr.yaw = 2 * yaw - tr.yaw;
    }
    [land.x, land.z] = flip(land.x, land.z);
    land.yaw = 2 * yaw - land.yaw;
    for (const fl of flights) {
      [fl.x, fl.z] = flip(fl.x, fl.z);
      fl.yaw = 2 * yaw - fl.yaw;
    }
    for (let i = 0; i < polys.length; i++) polys[i] = polys[i].map(([x, z]) => flip(x, z));
  }
  return { treads, land, polys, flights };
}

// ---- placement computation ------------------------------------------
// Returns a descriptor with every field the visual/collider builders need,
// or null when the slot is structurally impossible (missing support, stairs
// with nothing to climb). A descriptor may also carry `bad` for placements
// the height rules refuse. Overlap checks happen separately in conflictReason().
// Foundations and floors are free-placed at world (x, z); walls and stairs
// hang off a foundation id plus one of the polygon edges around it.
function computePlacement(slot) {
  const t = slot.type;
  const d = { type: t };

  if (t === 'foundation_sq' || t === 'foundation_tri') {
    d.x = slot.x; d.z = slot.z;
    d.cx = d.x; d.cz = d.z;
    d.yaw = slot.yaw || 0;
    d.poly = foundationPoly(t, d.x, d.z, d.yaw);
    const tr = terrainUnder(d.poly);
    // The slab always sits on the ground under the aim, uphill or down. A slot
    // that snapped to an existing foundation takes that foundation's exact top
    // so the join stays level; a slot beside an existing foundation keeps the
    // shared build level; a free placement follows the terrain instead.
    let top = tr.max + FOUND_RISE;
    if (BUILD.level !== null && tr.max <= BUILD.level - 0.02 &&
        tr.slope <= MAX_SLOPE && nearFoundation(d.x, d.z)) top = BUILD.level;
    if (slot.snapTo) {
      const nf = foundationById(slot.snapTo);
      if (nf) top = nf.maxY;
    }
    d.top = top;
    d.bottom = tr.min - FOUND_SINK;
    // Clipping part of the slab under the ground is fine, but a snapped top
    // hanging far above the ground (a pillar) or buried below every terrain
    // point under the footprint (invisible) are not placements.
    if (slot.snapTo && top - tr.max > MAX_ABOVE_GROUND) d.bad = 'too far off the ground';
    else if (top < tr.min - 1e-6) d.bad = 'fully under the terrain';
    d.minY = d.bottom; d.maxY = d.top;
    return d;
  }

  if (t === 'l_stairs' || t === 'u_stairs') {
    // L/U stairs seat on a square foundation or square floor top only, and
    // snap onto that tile: the footprint is anchored so the first step's
    // seat-side face sits flush with the support tile's edge on the climbing
    // side (the stairs start right on the edge, not inset) while the
    // perpendicular extent stays centred on the tile; the yaw is the support's
    // own yaw offset by quarter turns, cycled with R. The slope is 45Â°: the
    // tread depth equals the riser height.
    const sup = slot.sup != null ? pieceById(slot.sup) : null;
    if (!sup || !IS_SUPPORT_TOP(sup.type) || !sup.d) return null;
    d.sup = sup.id;
    d.yaw = slot.yaw || 0;
    d.base = sup.maxY;
    d.n = LADDER_RISERS;
    d.rise = WALL_H / d.n;
    d.tread = d.rise; // 45 degrees: tread depth = riser height
    // Anchor to the tile: lay it out once at the seat, project the footprint
    // along the climb direction u=(sin yaw, cos yaw) and its perpendicular
    // v=(cos yaw, -sin yaw), then slide it so the seat-side face is flush
    // with the tile edge on that side and the other extent is centred.
    const cs = Math.cos(d.yaw), sn = Math.sin(d.yaw);
    d.x = sup.x; d.z = sup.z;
    const raw = stairsTopLayout(t, d);
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const q of raw.polys)
      for (const [px, pz] of q) {
        const rx = px - sup.x, rz = pz - sup.z;
        const pu = rx * sn + rz * cs;
        const pv = rx * cs - rz * sn;
        if (pu < minU) minU = pu;
        if (pu > maxU) maxU = pu;
        if (pv < minV) minV = pv;
        if (pv > maxV) maxV = pv;
      }
    const du = -BUILD_CELL / 2 - minU;
    const dv = -(minV + maxV) / 2;
    d.x += du * sn + dv * cs;
    d.z += du * cs - dv * sn;
    const lay = stairsTopLayout(t, d);
    d.treads = lay.treads;
    d.land = lay.land;
    d.polys = lay.polys;
    d.flights = lay.flights;
    d.cx = d.x; d.cz = d.z;
    d.minY = d.base; d.maxY = d.base + WALL_H;
    return d;
  }

  const f = slot.fid != null ? foundationById(slot.fid) : null;
  if (slot.fid != null && !f) return null;
  if (f) d.fid = f.id;

  // Walls snap to three kinds of support â€” the top of an existing wall (the
  // next storey stacks straight up), an edge of a floor slab, or an edge of a
  // foundation â€” and never land free: every wall placement must find one.
  if (IS_WALL(t)) {
    const sup = slot.sup != null ? pieceById(slot.sup) : null;
    if (slot.sup != null && (!sup || !sup.d)) return null;
    if (sup && IS_WALL(sup.type)) {
      // Stack on the wall's own line: same midpoint and yaw, base at its top.
      d.sup = sup.id;
      d.mid = sup.d.mid;
      d.cx = sup.d.cx; d.cz = sup.d.cz;
      d.yaw = sup.d.yaw;
      d.base = sup.maxY;
      d.top = d.base + WALL_H;
      d.poly = edgeRect(sup.d.mid[0], sup.d.mid[1], d.yaw);
      d.minY = d.base; d.maxY = d.top;
      return d;
    }
    if (sup && IS_FLOOR(sup.type)) {
      // Floor edge: the same edge geometry a foundation edge gives, seated
      // on the slab top.
      const edges = polyEdges(sup.d.poly);
      const E = edges[slot.e | 0];
      if (!E) return null;
      d.sup = sup.id;
      d.e = slot.e | 0;
      d.mid = E.mid;
      d.cx = E.mid[0]; d.cz = E.mid[1];
      d.yaw = E.wallYaw;
      d.base = sup.maxY;
      d.top = d.base + WALL_H;
      d.poly = edgeRect(E.mid[0], E.mid[1], d.yaw);
      d.minY = d.base; d.maxY = d.top;
      return d;
    }
    if (sup) return null; // walls seat on walls, floors and foundations only
    if (!f) return null;
    const edges = polyEdges(foundationPoly(f.type, f.x, f.z, f.yaw));
    const E = edges[slot.e | 0];
    if (!E) return null;
    d.e = slot.e | 0;
    d.mid = E.mid;
    d.cx = E.mid[0]; d.cz = E.mid[1];
    d.yaw = E.wallYaw;
    d.base = f.maxY;
    d.top = d.base + WALL_H;
    d.poly = edgeRect(E.mid[0], E.mid[1], d.yaw);
    d.minY = d.base; d.maxY = d.top;
    return d;
  }

  if (!f && !IS_FLOOR(t)) return null;

  if (t === 'stairs') {
    const edges = polyEdges(foundationPoly(f.type, f.x, f.z, f.yaw));
    const E = edges[slot.e | 0];
    if (!E) return null;
    if (wallOrStairOnEdge(f, slot.e)) return null; // the stairs take the open edge
    d.e = slot.e | 0;
    d.mid = E.mid;
    d.cx = E.mid[0]; d.cz = E.mid[1];
    const level = f.maxY;
    // The run length and the foot terrain are coupled (run depends on the
    // rise, the rise on the foot height); iterate a few times to settle.
    let run = 2.5, n = 1, terrainFoot = 0;
    for (let k = 0; k < 4; k++) {
      terrainFoot = sampleTerrain(E.mid[0] + E.n[0] * run, E.mid[1] + E.n[1] * run);
      const rise = level - terrainFoot;
      n = Math.max(1, Math.min(8, Math.ceil(rise / ST_RISE_MAX)));
      run = n * ST_TREAD;
    }
    const totalRise = level - terrainFoot;
    if (totalRise < 0.05) return null; // nothing to climb
    d.yaw = E.stairYaw;
    d.n = n; d.run = run; d.rise = totalRise / n;
    d.base = level; d.terrainFoot = terrainFoot;
    d.minY = terrainFoot - 0.3; d.maxY = level;
    const lay = stairLayout(t, d);
    d.treads = lay.treads;
    d.land = lay.land;
    d.polys = lay.polys;
    const cs = Math.cos(d.yaw), sn = Math.sin(d.yaw);
    const hw = ST_W / 2;
    d.poly = [[-hw, 0], [hw, 0], [hw, run], [-hw, run]].map(([lx, lz]) =>
      [E.mid[0] + lx * cs + lz * sn, E.mid[1] - lx * sn + lz * cs]);
    return d;
  }

  if (IS_FLOOR(t)) {
    if (slot.snapFloor != null) {
      // A floor joined flush to another floor/walkable slab: copy the top of
      // the slab it snapped to instead of floating at a global build height.
      // The anchor may be a floor slab or (when standing on a foundation) the
      // foundation's walking top.
      const anchor = pieceById(slot.snapFloor);
      if (!anchor || !anchor.d || !(IS_FLOOR(anchor.type) || IS_FOUND(anchor.type))) return null;
      d.x = slot.x; d.z = slot.z;
      d.yaw = slot.yaw || 0;
      d.top = anchor.maxY;
      d.snapFloor = anchor.id;
    } else if (f) {
      // Floors seat on their foundation, so they copy its yaw to keep the wall
      // line up.
      d.x = f.x; d.z = f.z;
      d.yaw = f.yaw;
      d.top = f.maxY + WALL_H;
    } else {
      // No free-floating slabs in mid-air. A floor must either sit on its
      // foundation or snap edge-to-edge onto an existing floor (or the
      // walkable slab under the player's feet).
      return null;
    }
    d.cx = d.x; d.cz = d.z;
    d.minY = d.top - FLOOR_T; d.maxY = d.top;
    d.poly = foundationPoly(t === 'floor_sq' ? 'foundation_sq' : 'foundation_tri', d.x, d.z, d.yaw);
    return d;
  }

  return null;
}

// Reject a placement that overlaps another piece, a tree, a boulder, the
// cabin, or the player. Returns a reason string, or null when clear.
const IS_WALL = (t) => t === 'wall' || t === 'wall_window' || t === 'wall_doorway';
const IS_FLOOR = (t) => t === 'floor_sq' || t === 'floor_tri';
const IS_FOUND = (t) => t === 'foundation_sq' || t === 'foundation_tri';
// Tops an L/U piece can seat on: the walking surface of a square foundation
// or a square floor only â€” triangular tiles and bare ground are not supports.
const IS_SUPPORT_TOP = (t) => t === 'foundation_sq' || t === 'floor_sq';

// Existing walkable slabs that a new floor can join edge-to-edge. `underfoot`
// is the actual slab supporting the player's feet (the one the new tile is
// placed in front of); `others` are other built floor slabs, used to continue
// a platform's frontier when the adjacent tile is already occupied.
function floorJoinAnchors() {
  const underfoot = [], others = [];
  for (const p of BUILD.pieces) {
    if (!p.d || !p.d.poly) continue;
    const walkTop = IS_FLOOR(p.type) || IS_FOUND(p.type);
    if (!walkTop) continue;
    const under = Math.abs(pos.y - p.maxY) <= 0.1 &&
      pointInPoly([pos.x, pos.z], p.d.poly);
    if (under) underfoot.push(p);
    else if (IS_FLOOR(p.type)) others.push(p);
  }
  return { underfoot, others };
}

// The four/three edge-flush neighbour slots for a new floor of `type` around
// an existing slab `anchor`, at the anchor's own top. Same centroid-to-edge
// geometry snapYaw already uses for foundations, so triangle/square mixes
// share their full edge without a gap or overlap.
function floorJoinSlots(type, anchor) {
  const edges = polyEdges(anchor.d.poly);
  const r = type === 'floor_sq' ? BUILD_CELL / 2 : TRI_R / 2;
  const out = [];
  for (const E of edges) {
    const target = Math.atan2(-E.n[1], -E.n[0]);
    const x = E.mid[0] + E.n[0] * r;
    const z = E.mid[1] + E.n[1] * r;
    out.push({
      type, x, z, yaw: snapYaw(type, target, anchor.yaw),
      snapFloor: anchor.id,
    });
  }
  return out;
}

// Footprint rectangles of a piece or descriptor: L/U stairs span several
// rects (two flights + landing); everything else is the single d.poly.
const polysOf = (x) => {
  const ps = x.polys || (x.d && x.d.polys);
  return ps && ps.length ? ps : [x.poly];
};

function conflictReason(d) {
  for (const p of BUILD.pieces) {
    if (d.maxY <= p.minY + 1e-3 || d.minY >= p.maxY - 1e-3) continue; // no vertical overlap
    // L/U stairs seat flush against the tile edge where their low entrance
    // starts. A wall/window/doorway on that same entrance edge is therefore a
    // doorframe the ladder is allowed to stand against, not an overlap
    // conflict. (The wall keeps its own collider; this only permits placing
    // the stairs there, in either order.) Walls elsewhere do not intersect the
    // stair footprint and remain conflicts as usual.
    const stairD = d.type === 'l_stairs' || d.type === 'u_stairs';
    const stairP = p.type === 'l_stairs' || p.type === 'u_stairs';
    if (stairD && IS_WALL(p.type) && p.d && Math.abs(p.d.base - d.base) < 1e-3) continue;
    if (stairP && IS_WALL(d.type) && p.d && Math.abs(p.d.base - d.base) < 1e-3) continue;
    // Floor slabs seat on the wall tops, so their footprints necessarily cross
    // the walls' top edge band â€” that is structural contact, not a conflict.
    if ((IS_FLOOR(d.type) && IS_WALL(p.type)) || (IS_FLOOR(p.type) && IS_WALL(d.type))) continue;
    // Perpendicular walls meeting at a cell corner each overhang the corner
    // line by half their thickness; that joint is real carpentry, not a
    // conflict. A duplicate on the same edge (or a true crossing) overlaps
    // orders of magnitude more, so WALL_T^2 separates the two cases.
    if (IS_WALL(d.type) && IS_WALL(p.type) && polyAreaOverlap(d.poly, p.poly) <= WALL_T * WALL_T) continue;
    // A stair whose top tread lands on a floor slab's walking surface climbs
    // through the slab like an opening in the deck; that contact is
    // structural, not a conflict.
    const slab = IS_FLOOR(d.type) ? d : IS_FLOOR(p.type) ? p : null;
    if (slab) {
      const other = slab === d ? p : d;
      const od = other.d || other; // pieces carry the descriptor under .d
      if (od.sup != null && Math.abs(other.maxY - slab.top) < 0.05) continue;
    }
    for (const q of polysOf(d))
      for (const r of polysOf(p))
        if (polysOverlap(q, r)) return 'overlaps another piece';
  }
  for (const t of trees) {
    if (t.state !== 'alive') continue;
    const bx = t.col.x, bz = t.col.z;
    if (Math.abs(bx - d.cx) > 8 || Math.abs(bz - d.cz) > 8) continue;
    let hit = false;
    for (const q of polysOf(d)) {
      if (pointInPoly([bx, bz], q)) { hit = true; break; }
      const [qx, qz] = closestOnPoly(q, bx, bz);
      const rr = t.col.r + 0.05;
      if ((bx - qx) * (bx - qx) + (bz - qz) * (bz - qz) < rr * rr) { hit = true; break; }
    }
    if (hit) return 'a tree is here';
  }
  for (const b of boulderPositions) {
    if (Math.abs(b.x - d.cx) > 8 || Math.abs(b.z - d.cz) > 8) continue;
    let hit = false;
    for (const q of polysOf(d)) {
      if (pointInPoly([b.x, b.z], q)) { hit = true; break; }
      const [qx, qz] = closestOnPoly(q, b.x, b.z);
      if ((b.x - qx) * (b.x - qx) + (b.z - qz) * (b.z - qz) < 1.2) { hit = true; break; }
    }
    if (hit) return 'a boulder is here';
  }
  {
    const hx = 4.9, hz = 3.9; // cabin footprint + margin
    const cabinPoly = [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]].map(([lx, lz]) =>
      [cabin.x + lx * cabin.cs + lz * cabin.sn, cabin.z - lx * cabin.sn + lz * cabin.cs]);
    for (const q of polysOf(d))
      if (polysOverlap(q, cabinPoly)) return 'the cabin is here';
  }
  // Floor slabs are ceilings you build overhead as much as decks you stand
  // on, so standing under one is never a conflict.
  if (!IS_FLOOR(d.type)) {
    // L/U stairs are checked against the player's actual centre point: their
    // footprint already reaches the edges of the support tile, so the usual
    // radius margin wrongly vetoed a stair on the neighbouring tile while the
    // player stood just across the shared edge of a 2x1 room.
    const stairFootprint = d.type === 'l_stairs' || d.type === 'u_stairs';
    for (const q of polysOf(d)) {
      if (pointInPoly([pos.x, pos.z], q)) return 'you are standing there';
      if (stairFootprint) continue;
      const [qx, qz] = closestOnPoly(q, pos.x, pos.z);
      if ((pos.x - qx) * (pos.x - qx) + (pos.z - qz) * (pos.z - qz) < PLAYER_RADIUS * PLAYER_RADIUS)
        return 'you are standing there';
    }
  }
  return null;
}

function validateSlot(slot) {
  const d = computePlacement(slot);
  if (!d) return { ok: false, reason: 'blocked', d: null };
  if (d.bad) return { ok: false, reason: d.bad, d };
  const why = conflictReason(d);
  if (why) return { ok: false, reason: why, d };
  return { ok: true, reason: '', d };
}

// ---- visual / collider / floor builders ------------------------------
// Builds every mesh, collider and floor region for a descriptor. When ghost
// is true the meshes use the ghost material and nothing is registered with
// the physics world (preview only).
function buildPieceInto(d, group, colliders, floors, ghost) {
  const t = d.type;
  const addMesh = (geo, mat, sx, sy, sz, x, y, z, ry) => {
    const mesh = new THREE.Mesh(geo, ghost ? buildGhostMat : mat);
    mesh.scale.set(sx, sy, sz);
    mesh.position.set(x, y, z);
    if (ry) mesh.rotation.y = ry;
    group.add(mesh);
    return mesh;
  };

  if (t === 'foundation_sq' || t === 'foundation_tri') {
    const h = d.top - d.bottom;
    if (t === 'foundation_sq') {
      addMesh(unitBox, buildMatStone, BUILD_CELL, h, BUILD_CELL, d.cx, (d.top + d.bottom) / 2, d.cz, d.yaw);
    } else {
      addMesh(TRI_GEO, buildMatStone, 1, h, 1, d.x, d.bottom, d.z, -d.yaw);
    }
    if (!ghost) {
      const f = t === 'foundation_sq'
        ? { cx: d.cx, cz: d.cz, cs: Math.cos(d.yaw), sn: Math.sin(d.yaw), ox: 0, oz: 0, hx: BUILD_CELL / 2, hz: BUILD_CELL / 2, top: d.top }
        : { tri: d.poly, top: d.top };
      addFloor(f); floors.push(f);
      // The whole slab is solid, not just its top surface: the sides block
      // walking through it. stepAllow keeps a low edge step-upable instead of
      // turning a 30 cm ledge into an invisible wall.
      const sideCol = { y0: d.bottom, y1: d.top, stepAllow: STEP_OVER };
      if (t === 'foundation_sq') {
        const c = Object.assign({ t: 4, x: d.cx, z: d.cz, cs: Math.cos(d.yaw), sn: Math.sin(d.yaw), hx: BUILD_CELL / 2, hz: BUILD_CELL / 2 }, sideCol);
        addCollider(c); colliders.push(c);
      } else {
        const c = Object.assign({ t: 5, poly: d.poly }, sideCol);
        addCollider(c); colliders.push(c);
      }
    }
    if (!ghost) {
      // Masonry detail: alternating dressed capstone blocks around every side,
      // mortar joints on the top paving, and radial inlays on triangle slabs.
      const det = addBuildDetail(group, t === 'foundation_sq' ? d.cx : d.x, d.bottom, t === 'foundation_sq' ? d.cz : d.z, t === 'foundation_sq' ? d.yaw : -d.yaw);
      const h = d.top - d.bottom;
      const capMats = [buildMatStoneL, buildMatStone, buildMatStoneL, buildMatStoneD];
      if (t === 'foundation_sq') {
        for (let s = 0; s < 4; s++) {
          const sg = new THREE.Group(); sg.rotation.y = s * Math.PI / 2; det.add(sg);
          for (let i = 0; i < 4; i++) {
            bdBox(sg, 0.705, 0.175, 0.07, -1.11 + i * 0.74, h - 0.105, 1.502, capMats[(i + s) % 4]);
            bdRivet(sg, -1.11 + i * 0.74 + 0.27, h - 0.105, 1.539, 0.024, 0.024, 0.012, buildMatStoneD);
          }
        }
        // Top paving grout joints (8 mm relief only, walkable as before).
        for (const u of [-0.75, 0, 0.75]) {
          bdBox(det, 0.03, 0.008, 2.88, u, h + 0.004, 0, buildMatMortar);
          bdBox(det, 2.88, 0.008, 0.03, 0, h + 0.004, u, buildMatMortar);
        }
      } else {
        const pts = triLocalPoly(0);
        for (let k = 0; k < 3; k++) {
          const a = pts[k], b = pts[(k + 1) % 3], dx = b[0] - a[0], dz = b[1] - a[1];
          const midx = (a[0] + b[0]) / 2 * 0.9746, midz = (a[1] + b[1]) / 2 * 0.9746;
          bdBox(det, 2.90, 0.175, 0.07, midx, h - 0.105, midz, capMats[k], 0, Math.atan2(-dz, dx), 0);
          for (let j = 0; j < 3; j++) bdRivet(det, midx + (dx / 3) * (j - 1), h - 0.105, midz + (dz / 3) * (j - 1), 0.024, 0.024, 0.014, buildMatStoneD, Math.atan2(-dz, dx));
          const vx = pts[k][0], vz = pts[k][1];
          bdBox(det, TRI_R * 0.70, 0.008, 0.032, vx * 0.47, h + 0.004, vz * 0.47, buildMatMortar, 0, Math.atan2(-vz, vx), 0);
        }
        bdRivet(det, 0, h + 0.008, 0, 0.11, 0.016, 0.11, buildMatStoneD);
      }
    }
    return;
  }

  if (t === 'wall' || t === 'wall_window' || t === 'wall_doorway') {
    const yaw = d.yaw, cs = Math.cos(yaw), sn = Math.sin(yaw);
    const [mx, mz] = d.mid;
    const base = d.base, top = d.base + WALL_H;
    const segs = [];
    if (t === 'wall') {
      segs.push({ lx: 0, y0: base, y1: top, hx: BUILD_CELL / 2, hz: WALL_T / 2, mat: buildMatPlank });
    } else if (t === 'wall_doorway') {
      const side = (BUILD_CELL - DOOR_W) / 2, sc = DOOR_W / 2 + side / 2;
      segs.push({ lx: -sc, y0: base, y1: top, hx: side / 2, hz: WALL_T / 2, mat: buildMatPlank });
      segs.push({ lx: sc, y0: base, y1: top, hx: side / 2, hz: WALL_T / 2, mat: buildMatPlank });
      segs.push({ lx: 0, y0: base + DOOR_H, y1: top, hx: DOOR_W / 2, hz: WALL_T / 2, mat: buildMatPlank });
    } else {
      const side = (BUILD_CELL - WIN_W) / 2, sc = WIN_W / 2 + side / 2;
      segs.push({ lx: -sc, y0: base, y1: top, hx: side / 2, hz: WALL_T / 2, mat: buildMatPlank });
      segs.push({ lx: sc, y0: base, y1: top, hx: side / 2, hz: WALL_T / 2, mat: buildMatPlank });
      segs.push({ lx: 0, y0: base, y1: base + WIN_SILL, hx: WIN_W / 2, hz: WALL_T / 2, mat: buildMatPlankD });
      segs.push({ lx: 0, y0: base + WIN_SILL + WIN_H, y1: top, hx: WIN_W / 2, hz: WALL_T / 2, mat: buildMatPlankD });
      segs.push({ lx: 0, y0: base + WIN_SILL, y1: base + WIN_SILL + WIN_H, hx: WIN_W / 2, hz: 0.03, mat: buildMatGlass, glass: true });
    }
    for (const s of segs) {
      const wx = mx + s.lx * cs, wz = mz - s.lx * sn;
      addMesh(unitBox, s.mat, s.hx * 2, s.y1 - s.y0, s.hz * 2, wx, (s.y0 + s.y1) / 2, wz, yaw);
      if (!ghost && !s.glass) {
        const c = { t: 4, x: wx, z: wz, cs, sn, hx: s.hx, hz: s.hz, y0: s.y0, y1: s.y1 };
        addCollider(c); colliders.push(c);
      }
    }
    if (!ghost) {
      // A narrow wall cap is a valid place to land/stand once the feet reach
      // its top. It is NOT a floor connection: only the top surface is
      // registered and playerGroundAt ignores it until the feet are near that
      // height, so it never grants a step up from the ground below.
      const wf = {
        cx: mx, cz: mz, cs, sn, ox: 0, oz: 0,
        hx: BUILD_CELL / 2 + WALL_TOP_MARGIN, hz: WALL_T / 2 + WALL_TOP_MARGIN, top,
      };
      addFloor(wf); floors.push(wf);
    }
    if (!ghost) {
      // Door-style panelling: alternating warm vertical boards inside a dark
      // timber frame with a diagonal brace and iron nail heads, all kept within
      // 16 mm of the structural face so ladders still sit flush on top.
      const det = addBuildDetail(group, mx, base, mz, yaw);
      const boardMats = [buildMatPlank, buildMatPlankL, buildMatPlankR, buildMatPlankD];
      const zc = 0.129, zf = 0.132;
      for (const side of [1, -1]) {
        const z = side * zc;
        if (t === 'wall') {
          bdBoardPanel(det, -1.474, 1.474, 0.14, 2.88, z, boardMats, 6);
          bdBox(det, 3.0, 0.18, 0.018, 0, 2.895, side * zf, buildMatTimber);
          bdBox(det, 3.0, 0.18, 0.018, 0, 0.105, side * zf, buildMatTimber);
          const ang = Math.atan2(2.50, 2.72), L = Math.hypot(2.72, 2.50);
          bdBox(det, L, 0.115, 0.016, 0, 1.45, side * 0.1315, buildMatTimberL, 0, 0, side > 0 ? ang : -ang);
          const dy = Math.sin(ang) * L / 2 * 0.94, dx = Math.cos(ang) * L / 2 * 0.94;
          for (const sgn of [-1, 1]) bdRivet(det, sgn * dx, 1.45 + side * sgn * dy, side * 0.139, 0.036, 0.036, 0.011, buildMatIronD);
        } else if (t === 'wall_window') {
          bdBoardPanel(det, -1.472, -0.632, 0.14, 2.88, z, boardMats, 2);
          bdBoardPanel(det, 0.632, 1.472, 0.14, 2.88, z, boardMats, 2);
          bdBoardPanel(det, -0.592, 0.592, 0.14, 0.995, z, boardMats, 3);
          bdBoardPanel(det, -0.592, 0.592, 2.215, 2.88, z, boardMats, 3);
          bdBox(det, 3.0, 0.18, 0.018, 0, 2.895, side * zf, buildMatTimber);
          bdBox(det, 3.0, 0.18, 0.018, 0, 0.105, side * zf, buildMatTimber);
          const zt = side * 0.133;
          // chunky timber window casing with lighter bevel beads
          bdBox(det, 1.52, 0.11, 0.022, 0, 1.005, zt, buildMatTimberL);
          bdBox(det, 1.52, 0.12, 0.022, 0, 2.2, zt, buildMatTimber);
          bdBox(det, 0.115, 1.32, 0.022, -0.6025, 1.60, zt, buildMatTimber);
          bdBox(det, 0.115, 1.32, 0.022, 0.6025, 1.60, zt, buildMatTimber);
          bdBox(det, 1.12, 0.035, 0.012, 0, 1.075, side * 0.138, buildMatPlankL);
          bdBox(det, 1.12, 0.035, 0.012, 0, 2.125, side * 0.138, buildMatPlankL);
          // leaded cross mullions dividing the pane into four lights
          bdBox(det, 0.06, 1.10, 0.022, 0, 1.60, side * 0.134, buildMatTimberL);
          bdBox(det, 1.10, 0.060, 0.022, 0, 1.60, side * 0.134, buildMatTimberL);
          for (const sx of [-1, 1]) for (const y of [1.03, 2.16]) bdRivet(det, sx * 0.64, y, side * 0.139, 0.032, 0.032, 0.010, buildMatBrassD);
        } else {
          bdBoardPanel(det, -1.472, -0.782, 0.14, 2.88, z, boardMats, 2);
          bdBoardPanel(det, 0.782, 1.472, 0.14, 2.88, z, boardMats, 2);
          bdBoardPanel(det, -0.742, 0.742, 2.235, 2.88, z, boardMats, 3);
          bdBox(det, 3.0, 0.18, 0.018, 0, 2.895, side * zf, buildMatTimber);
          bdBox(det, 3.0, 0.18, 0.018, 0, 0.105, side * zf, buildMatTimber);
          const zt = side * 0.133;
          // heavy timber casing sits just outside the 1.5 m clear opening
          bdBox(det, 0.145, 2.16, 0.022, -0.823, 1.08, zt, buildMatTimber);
          bdBox(det, 0.145, 2.16, 0.022, 0.823, 1.08, zt, buildMatTimber);
          bdBox(det, 1.80, 0.165, 0.022, 0, 2.1825, zt, buildMatTimber);
          bdBox(det, 1.93, 0.065, 0.022, 0, 2.295, zt, buildMatTimberL);
          bdBox(det, 0.04, 2.08, 0.012, -0.773, 1.06, side * 0.138, buildMatPlankL);
          bdBox(det, 0.04, 2.08, 0.012, 0.773, 1.06, side * 0.138, buildMatPlankL);
          bdBox(det, 0.14, 0.11, 0.014, 0, 2.185, side * 0.137, buildMatBrassD);
          for (const sx of [-1, 1]) for (const sy of [0.22, 0.90, 1.48]) bdRivet(det, sx * 0.824, sy, side * 0.139, 0.036, 0.036, 0.010, buildMatIronD);
          bdBox(det, 1.50, 0.035, 0.29, 0, 0.018, 0, buildMatStoneD);
        }
      }
    }
    return;
  }

  if (t === 'floor_sq' || t === 'floor_tri') {
    if (t === 'floor_sq') {
      addMesh(unitBox, buildMatPlank, BUILD_CELL, FLOOR_T, BUILD_CELL, d.cx, d.top - FLOOR_T / 2, d.cz, d.yaw);
    } else {
      addMesh(TRI_GEO, buildMatPlank, 1, FLOOR_T, 1, d.x, d.top - FLOOR_T, d.z, -d.yaw);
    }
    if (!ghost) {
      const f = t === 'floor_sq'
        ? { cx: d.cx, cz: d.cz, cs: Math.cos(d.yaw), sn: Math.sin(d.yaw), ox: 0, oz: 0, hx: BUILD_CELL / 2, hz: BUILD_CELL / 2, top: d.top }
        : { tri: d.poly, top: d.top };
      addFloor(f); floors.push(f);
      // The slab collides too: its edges stop a body approaching from below
      // or from the side. stepAllow marks the top lip as a walkable step: a
      // player on the last stair treads (feet within STEP_OVER of the slab
      // top) must be allowed to step up onto the connected floor instead of
      // being pushed back by the slab's side collider.
      const y0 = d.top - FLOOR_T, y1 = d.top - 0.01;
      const slabCol = { y0, y1, stepAllow: STEP_OVER };
      if (t === 'floor_sq') {
        const c = { t: 4, x: d.cx, z: d.cz, cs: Math.cos(d.yaw), sn: Math.sin(d.yaw), hx: BUILD_CELL / 2, hz: BUILD_CELL / 2, ...slabCol };
        addCollider(c); colliders.push(c);
      } else {
        const c = { t: 5, poly: d.poly, ...slabCol };
        addCollider(c); colliders.push(c);
      }
    }
    if (!ghost) {
      // Plank floor: six alternating boards over the slab, timber fascia around
      // the edges with iron nail heads, and exposed joists underneath.
      const det = addBuildDetail(group, t === 'floor_sq' ? d.cx : d.x, d.top, t === 'floor_sq' ? d.cz : d.z, t === 'floor_sq' ? d.yaw : -d.yaw);
      if (t === 'floor_sq') {
        const mats = [buildMatPlankL, buildMatPlank, buildMatPlankR, buildMatPlankL, buildMatPlank, buildMatPlankD];
        const w = 0.472, gap = 0.015;
        for (let i = 0; i < 6; i++) bdBox(det, w, 0.012, 2.94, -(5 * (w + gap)) / 2 + i * (w + gap), 0.005, 0, mats[i]);
        for (const s of [-1, 1]) {
          bdBox(det, 3.06, 0.11, 0.06, 0, -0.055, s * 1.49, buildMatTimber);
          bdBox(det, 0.06, 0.11, 3.06, s * 1.49, -0.055, 0, buildMatTimber);
          for (const u of [-1.12, -0.37, 0.37, 1.12]) bdRivet(det, u, -0.055, s * 1.523, 0.027, 0.027, 0.012, buildMatIronD);
          for (const u of [-1.12, -0.37, 0.37, 1.12]) bdRivet(det, s * 1.523, -0.055, u, 0.012, 0.027, 0.027, buildMatIronD);
          // brass corner caps tie the fascia rails together
          for (const v of [-1, 1]) bdBox(det, 0.10, 0.075, 0.10, s * 1.46, -0.055, v * 1.46, buildMatBrassD);
        }
        for (const u of [-1.08, 0, 1.08]) bdBox(det, 0.12, 0.10, 3.0, u, -0.246, 0, buildMatTimber);
      } else {
        const inset = new THREE.Mesh(TRI_GEO, buildMatPlankL);
        inset.scale.set(0.84, 0.012, 0.84); inset.position.set(0, -0.004, 0); inset.userData.buildDetail = true; det.add(inset);
        const innerPanel = new THREE.Mesh(TRI_GEO, buildMatPlankR);
        innerPanel.scale.set(0.58, 0.015, 0.58); innerPanel.position.set(0, -0.003, 0); innerPanel.userData.buildDetail = true; det.add(innerPanel);
        bdRivet(det, 0, 0.015, 0, 0.095, 0.022, 0.095, buildMatBrassD);
        const pts = triLocalPoly(0);
        for (let k = 0; k < 3; k++) {
          const a = pts[k], b = pts[(k + 1) % 3], dx = b[0] - a[0], dz = b[1] - a[1], ry = Math.atan2(-dz, dx);
          bdBox(det, 2.90, 0.022, 0.115, ((a[0] + b[0]) / 2) * 0.974, 0.004, ((a[1] + b[1]) / 2) * 0.974, buildMatTimber, 0, ry, 0);
          bdBox(det, 2.70, 0.10, 0.095, ((a[0] + b[0]) / 2) * 0.93, -0.246, ((a[1] + b[1]) / 2) * 0.93, buildMatTimberL, 0, ry, 0);
          bdRivet(det, a[0] * 0.88, 0.012, a[1] * 0.88, 0.065, 0.018, 0.065, buildMatBrassD);
          bdRivet(det, a[0] * 0.5046, 0.014, a[1] * 0.5046, 0.034, 0.014, 0.034, buildMatIronD);
        }
      }
    }
    return;
  }

  if (t === 'l_stairs' || t === 'u_stairs') {
    // Plank-and-rail ladder: thin treads carried on two inclined stringer
    // rails per flight over an open gap underneath, plus the landing slab â€”
    // the old solid box from the seat up to each tread is gone.
    const RAIL_T = 0.14, RAIL_H = 0.16, TREAD_T = 0.09;
    for (const tr of d.treads) {
      const cs = Math.cos(tr.yaw), sn = Math.sin(tr.yaw);
      addMesh(unitBox, buildMatPlank, ST_W, TREAD_T, d.tread, tr.x, tr.top - TREAD_T / 2, tr.z, tr.yaw);
      if (!ghost) {
        const f = { cx: tr.x, cz: tr.z, cs, sn, ox: 0, oz: 0, hx: ST_W / 2, hz: d.tread / 2, top: tr.top, ladder: true };
        addFloor(f); floors.push(f);
        // The rung is a real slab too: its sides stop anyone walking into the
        // staircase at this height. stepAllow lets a climber rise onto the
        // next tread exactly as the walking-surface snap already does.
        // The walking body is 0.6 m wide, wider than a 0.167 m tread, so while
        // centred on one rung its footprint also overlaps up to four higher
        // rungs ahead. Allow those as steps too; the ground snap still only
        // lifts the feet onto a rung once its top is within STEP_OVER.
        const c = { t: 4, x: tr.x, z: tr.z, cs, sn, hx: ST_W / 2, hz: d.tread / 2,
          y0: tr.top - TREAD_T, y1: tr.top, stepAllow: Math.max(STEP_OVER, 4.5 * d.rise), hr: 0.05 };
        addCollider(c); colliders.push(c);
      }
    }
    if (d.land) {
      const cs = Math.cos(d.land.yaw), sn = Math.sin(d.land.yaw);
      addMesh(unitBox, buildMatPlankD, d.land.hx * 2, 0.08, d.land.hz * 2,
              d.land.x, d.land.top - 0.04, d.land.z, d.land.yaw);
      if (!ghost) {
        const f = { cx: d.land.x, cz: d.land.z, cs, sn, ox: 0, oz: 0, hx: d.land.hx, hz: d.land.hz, top: d.land.top, ladder: true };
        addFloor(f); floors.push(f);
        const c = { t: 4, x: d.land.x, z: d.land.z, cs, sn, hx: d.land.hx, hz: d.land.hz,
          y0: d.land.top - 0.08, y1: d.land.top, stepAllow: STEP_OVER, hr: 0.05 };
        addCollider(c); colliders.push(c);
      }
    }
    // Two stringers per flight, one under each side of the treads, tops a hair
    // above the tread faces so the ladder reads like the reference ladders.
    for (const fl of d.flights) {
      const slope = Math.atan2(fl.y1 - fl.y0, fl.len);
      const cs = Math.cos(fl.yaw), sn = Math.sin(fl.yaw);
      const midx = fl.x + sn * fl.len / 2, midz = fl.z + cs * fl.len / 2;
      const midy = (fl.y0 + fl.y1) / 2 + 0.12 - (RAIL_H / 2) * Math.cos(slope);
      for (const side of [-1, 1]) {
        const off = side * (ST_W / 2 - RAIL_T / 2);
        const mesh = addMesh(unitBox, buildMatPlankD, RAIL_T, RAIL_H, fl.len,
          midx + cs * off, midy, midz - sn * off, fl.yaw);
        mesh.rotation.order = 'YXZ';
        mesh.rotation.x = -slope;
        // The inclined stringers are visible hand-rails only. They deliberately
        // have no collision record: a climber on an L/U stair must be able to
        // walk straight off the open side (and step off the end) into a fall
        // instead of being fenced in by an invisible-to-jump rail hitbox.
      }
    }
    if (!ghost) {
      // Ladder-stair joinery: every rung gets a lighter inset wearing board and
      // brass end caps, the landing gets a board inlay with brass corner caps,
      // and each inclined handrail gets a pale top bead with rivets.
      const det = addBuildDetail(group, 0, 0, 0, 0);
      let ti = 0;
      for (const tr of d.treads) {
        const cs = Math.cos(tr.yaw), sn = Math.sin(tr.yaw);
        bdBox(det, ST_W - 0.12, 0.012, d.tread * 0.62, tr.x, tr.top + 0.004, tr.z, ti % 2 ? buildMatPlankL : buildMatPlank, 0, tr.yaw, 0);
        for (const side of [-1, 1]) {
          const ox = cs * side * (ST_W / 2 - 0.085), oz = -sn * side * (ST_W / 2 - 0.085);
          bdRivet(det, tr.x + ox, tr.top + 0.012, tr.z + oz, 0.036, 0.014, 0.036, buildMatBrassD, tr.yaw);
        }
        ti++;
      }
      if (d.land) {
        const L = d.land, cs = Math.cos(L.yaw), sn = Math.sin(L.yaw), n = 3, gap = 0.012;
        const w = (L.hx * 2 - gap * (n - 1)) / n;
        for (let i = 0; i < n; i++) {
          const lx = -L.hx + w / 2 + i * (w + gap);
          bdBox(det, w, 0.012, L.hz * 2 * 0.92, L.x + lx * cs, L.top + 0.004, L.z - lx * sn, i % 2 ? buildMatPlankL : buildMatPlankR, 0, L.yaw, 0);
        }
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          const lx = sx * (L.hx - 0.10), lz = sz * (L.hz - 0.10);
          bdRivet(det, L.x + lx * cs + lz * sn, L.top + 0.012, L.z - lx * sn + lz * cs, 0.045, 0.018, 0.045, buildMatBrassD, L.yaw);
        }
      }
      for (const fl of d.flights) {
        const slope = Math.atan2(fl.y1 - fl.y0, fl.len), cs = Math.cos(fl.yaw), sn = Math.sin(fl.yaw);
        const midx = fl.x + sn * fl.len / 2, midz = fl.z + cs * fl.len / 2;
        const midy = (fl.y0 + fl.y1) / 2 + 0.12 - (RAIL_H / 2) * Math.cos(slope);
        for (const side of [-1, 1]) {
          const off = side * (ST_W / 2 - RAIL_T / 2);
          const rg = new THREE.Group();
          rg.position.set(midx + cs * off, midy, midz - sn * off);
          rg.rotation.order = 'YXZ'; rg.rotation.x = -slope; rg.rotation.y = fl.yaw;
          det.add(rg);
          bdBox(rg, RAIL_T + 0.012, 0.032, fl.len * 0.985, 0, RAIL_H / 2 + 0.004, 0, buildMatTimberL);
          for (const u of [-0.34, 0, 0.34]) bdRivet(rg, 0, RAIL_H / 2 + 0.024, u * fl.len, 0.03, 0.012, 0.03, buildMatBrassD);
        }
      }
    }
    return;
  }

  if (t === 'stairs') {
    // Treads are oriented boxes: each top is a walking surface, and every
    // step edge differs by one riser (<= ST_RISE_MAX) so the flight stays
    // walkable.
    const commonBottom = d.terrainFoot - 0.3;
    for (const tr of d.treads) {
      const h = tr.top - commonBottom;
      if (h <= 0) continue;
      const cs = Math.cos(tr.yaw), sn = Math.sin(tr.yaw);
      addMesh(unitBox, buildMatPlank, ST_W, h, ST_TREAD, tr.x, (commonBottom + tr.top) / 2, tr.z, tr.yaw);
      if (!ghost) {
        const f = { cx: tr.x, cz: tr.z, cs, sn, ox: 0, oz: 0, hx: ST_W / 2, hz: ST_TREAD / 2, top: tr.top };
        addFloor(f); floors.push(f);
      }
    }
    if (d.land) {
      const padH = d.land.top - commonBottom;
      if (padH > 0) {
        const cs = Math.cos(d.land.yaw), sn = Math.sin(d.land.yaw);
        addMesh(unitBox, buildMatPlankD, ST_W, padH, ST_W, d.land.x, (commonBottom + d.land.top) / 2, d.land.z, d.land.yaw);
        if (!ghost) {
          const f = { cx: d.land.x, cz: d.land.z, cs, sn, ox: d.land.ox, oz: d.land.oz, hx: d.land.hx, hz: d.land.hz, top: d.land.top };
          addFloor(f); floors.push(f);
        }
      }
    }
    if (!ghost) {
      // Solid straight stair: every tread receives a pale inset wearing board
      // framed by two dark timber side nosings with iron studs; the landing is
      // finished with boards, a timber border and brass corner caps.
      const det = addBuildDetail(group, 0, 0, 0, 0);
      let ti = 0;
      for (const tr of d.treads) {
        if (tr.top - commonBottom <= 0) continue;
        const cs = Math.cos(tr.yaw), sn = Math.sin(tr.yaw);
        bdBox(det, ST_W - 0.15, 0.014, ST_TREAD * 0.60, tr.x, tr.top + 0.004, tr.z, ti % 2 ? buildMatPlankL : buildMatPlankR, 0, tr.yaw, 0);
        for (const side of [-1, 1]) {
          const off = side * (ST_W / 2 - 0.035);
          const px = tr.x + cs * off, pz = tr.z - sn * off;
          bdBox(det, 0.068, 0.042, ST_TREAD + 0.024, px, tr.top - 0.012, pz, buildMatTimber, 0, tr.yaw, 0);
          bdRivet(det, px, tr.top + 0.012, pz, 0.032, 0.016, 0.032, buildMatIronD, tr.yaw);
        }
        // Dressed riser boards, dark corner posts and framed side panels turn
        // the old plain solid blocks into panelled joinery.
        const fx = Math.sin(tr.yaw), fz = Math.cos(tr.yaw); // local +Z in world
        const rx = tr.x + fx * (ST_TREAD / 2 + 0.008), rz = tr.z + fz * (ST_TREAD / 2 + 0.008);
        bdBox(det, ST_W - 0.17, 0.29, 0.014, rx, tr.top - 0.163, rz, ti % 2 ? buildMatPlankL : buildMatPlankR, 0, tr.yaw, 0);
        bdBox(det, ST_W - 0.17, 0.035, 0.018, rx, tr.top - 0.043, rz + 0, buildMatTimberL, 0, tr.yaw, 0);
        for (const side of [-1, 1]) {
          const off = side * (ST_W / 2 - 0.055);
          const px2 = tr.x + cs * off + fx * (ST_TREAD / 2 + 0.009), pz2 = tr.z - sn * off + fz * (ST_TREAD / 2 + 0.009);
          bdBox(det, 0.090, 0.30, 0.022, px2, tr.top - 0.165, pz2, buildMatTimber, 0, tr.yaw, 0);
          bdRivet(det, px2, tr.top - 0.13, pz2, 0.028, 0.028, 0.014, buildMatBrassD, tr.yaw);
          // side panel on each outer flank, sized to the visible rise above terrain
          const H = tr.top - d.terrainFoot - 0.07;
          if (H > 0.08) {
            const offS = side * (ST_W / 2 + 0.008);
            const sx = tr.x + cs * offS, sz = tr.z - sn * offS;
            bdBox(det, 0.014, H, ST_TREAD - 0.075, sx, tr.top - 0.035 - H / 2, sz, ti % 2 ? buildMatPlankR : buildMatPlankL, 0, tr.yaw, 0);
            bdRivet(det, sx + cs * side * 0.010, tr.top - 0.085, sz - sn * side * 0.010, 0.014, 0.032, 0.032, buildMatIronD);
            bdRivet(det, sx + cs * side * 0.010, tr.top - 0.035 - H + 0.035, sz - sn * side * 0.010, 0.014, 0.028, 0.028, buildMatBrassD);
          }
        }
        ti++;
      }
      if (d.land && d.land.top - commonBottom > 0) {
        const L = d.land, cs = Math.cos(L.yaw), sn = Math.sin(L.yaw);
        const n = 3, gap = 0.014, w = (ST_W - 0.15 - gap * (n - 1)) / n;
        for (let i = 0; i < n; i++) {
          const lx = -(ST_W - 0.15) / 2 + w / 2 + i * (w + gap);
          bdBox(det, w, 0.014, ST_W - 0.17, L.x + lx * cs, L.top + 0.004, L.z - lx * sn, i % 2 ? buildMatPlankL : buildMatPlankR, 0, L.yaw, 0);
        }
        for (const s of [-1, 1]) {
          bdBox(det, ST_W + 0.02, 0.036, 0.07, L.x + sn * s * (ST_W / 2 - 0.012), L.top + 0.00, L.z + cs * s * (ST_W / 2 - 0.012), buildMatTimber, 0, L.yaw, 0);
          bdBox(det, 0.07, 0.036, ST_W + 0.02, L.x + cs * s * (ST_W / 2 - 0.012), L.top + 0.00, L.z - sn * s * (ST_W / 2 - 0.012), buildMatTimber, 0, L.yaw, 0);
        }
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          const lx = sx * (ST_W / 2 - 0.09), lz = sz * (ST_W / 2 - 0.09);
          bdRivet(det, L.x + lx * cs + lz * sn, L.top + 0.022, L.z - lx * sn + lz * cs, 0.045, 0.018, 0.045, buildMatBrassD, L.yaw);
        }
      }
    }
    return;
  }
}

// Read-only summary of the detailed building-piece models for browser probes.
function describeBuildPiece(piece) {
  const g = piece.group, det = g.userData.buildDetail;
  const direct = g.children.filter((c) => c.isMesh);
  const detail = [];
  if (det) det.traverse((o) => { if (o.isMesh) detail.push(o); });
  return {
    type: piece.type, id: piece.id,
    directMeshes: direct.length, detailMeshes: detail.length, totalVisibleMeshes: direct.length + detail.length,
    hasDetailGroup: !!det, detailGroupName: det ? det.name : null,
    detailColors: [...new Set(detail.map((m) => '#' + m.material.color.getHexString()))],
    detailMaterials: [...new Set(detail.map((m) => m.material.type))],
    detailVertices: detail.reduce((a, m) => a + m.geometry.attributes.position.count, 0),
    detailAllFlagged: detail.every((m) => m.userData.buildDetail === true),
    detailRoughness: [...new Set(detail.map((m) => m.material.roughness))],
    detailMetalness: [...new Set(detail.map((m) => m.material.metalness))],
  };
}
const buildModelsAPI = {
  detailMaterialPalette: ['plankL', 'plankR', 'timber', 'timberL', 'stoneL', 'stoneD', 'mortar', 'iron', 'brass'],
  get pieces() { return BUILD.pieces.map(describeBuildPiece); },
  get totalsByType() {
    const out = {};
    for (const p of BUILD.pieces) {
      const s = describeBuildPiece(p);
      if (!out[p.type]) out[p.type] = { count: 0, direct: s.directMeshes, details: s.detailMeshes, total: s.totalVisibleMeshes, colors: s.detailColors };
      out[p.type].count++;
    }
    return out;
  },
  describe: describeBuildPiece,
};

function pieceName(type) {
  const p = BUILD_BY_ID[type];
  return p ? p.name : type;
}

// ---- commit / remove ------------------------------------------------
function commitSlot(slot) {
  if (BUILD.pieces.length >= MAX_PIECES) {
    return { ok: false, reason: 'limit' };
  }
  const v = validateSlot(slot);
  if (!v.ok) {
    return { ok: false, reason: v.reason };
  }
  const d = v.d;
  const piece = {
    type: d.type, id: BUILD.nextId++, fid: d.fid, yaw: d.yaw, e: d.e,
    poly: d.poly, minY: d.minY, maxY: d.maxY, d,
    group: new THREE.Group(), meshes: [], colliders: [], floors: [],
  };
  if (d.x != null) { piece.x = d.x; piece.z = d.z; }
  buildPieceInto(d, piece.group, piece.colliders, piece.floors, false);
  buildGroup.add(piece.group);
  BUILD.pieces.push(piece);
  if ((d.type === 'foundation_sq' || d.type === 'foundation_tri') && BUILD.level === null) {
    BUILD.level = d.top;
  }
  if (MP && !applyingRemote) MP.publishBuildAdd(piece);
  return { ok: true, piece };
}

function removePiece(piece) {
  // Anything deployed into/onto this piece goes with it.
  removeDeployablesOnHost(piece.id);
  // Stairs seated on a support die with it, before anything else goes.
  for (const p of BUILD.pieces.slice())
    if (p.d && p.d.sup === piece.id) removePiece(p);
  // Foundations carry everything attached to them: drop the dependents first.
  if (piece.type === 'foundation_sq' || piece.type === 'foundation_tri') {
    for (const p of BUILD.pieces.slice())
      if (p.fid === piece.id) removePiece(p);
  }
  buildGroup.remove(piece.group);
  for (const c of piece.colliders) removeCollider(c);
  for (const f of piece.floors) removeFloor(f);
  const idx = BUILD.pieces.indexOf(piece);
  if (idx >= 0) BUILD.pieces.splice(idx, 1);
  if (BUILD.level !== null && !BUILD.pieces.some((p) =>
      p.type === 'foundation_sq' || p.type === 'foundation_tri')) {
    BUILD.level = null;
  }
  if (MP && !applyingRemote) MP.publishBuildRemove(piece);
}

// Remove the piece the crosshair is aimed at (within reach).
function removeAimed() {
  const ray = new THREE.Raycaster();
  ray.setFromCamera(CENTER_NDC, camera);
  const hits = ray.intersectObjects(buildGroup.children, true);
  for (const h of hits) {
    if (h.distance > BUILD_REACH) break;
    let obj = h.object;
    while (obj && obj.parent !== buildGroup) obj = obj.parent;
    for (const p of BUILD.pieces) {
      if (p.group === obj) {
        removePiece(p);
        return { ok: true };
      }
    }
  }
  return { ok: false };
}

// ---- candidate generation -------------------------------------------
// Every slot of the given type within reach of the aim, validated and sorted
// nearest-first â€” except a valid edge-flush join near the aim, which outranks
// everything else so a foundation placed beside an existing one snaps instead
// of drifting free at the raw aim point. Each entry:
// { slot, d, ok, reason, snap }.
function candidatesFor(type, aim) {
  const out = [];
  const reach2 = (BUILD_REACH + 0.5) * (BUILD_REACH + 0.5);
  const push = (slot, snap) => {
    const v = validateSlot(slot);
    out.push({ slot, d: v.d, ok: v.ok, reason: v.reason, snap: !!snap });
  };
  const near = (x, z) => (x - aim.x) * (x - aim.x) + (z - aim.z) * (z - aim.z) <= reach2;

  if (type === 'foundation_sq' || type === 'foundation_tri') {
    // Edge-flush join: near an existing foundation, offer the mirrored centre
    // that shares each edge, at the yaw that lays one of the joiner's edges
    // along it. Solving the yaw per edge (rather than copying the neighbour's)
    // lets a square join a triangle edge and vice versa.
    const snaps = [];
    for (const f of BUILD.pieces) {
      if (f.type !== 'foundation_sq' && f.type !== 'foundation_tri') continue;
      const edges = polyEdges(foundationPoly(f.type, f.x, f.z, f.yaw));
      for (let e = 0; e < edges.length; e++) {
        const N = edges[e].n, M = edges[e].mid;
        // The joiner presents the opposite normal across the shared edge.
        const target = Math.atan2(-N[1], -N[0]);
        // Park the joiner's centre one centroid-to-edge distance beyond the
        // shared edge, on the neighbour's far side, so the joiner's own edge
        // lands exactly on the neighbour's edge. Mirroring the neighbour's
        // centre instead only works between two squares (or two triangles): a
        // triangle's centre sits ~0.87 m from its edge, not 1.5 m, so the
        // mirrored slot leaves a ~0.63 m gap between the two faces.
        const r = type === 'foundation_sq' ? BUILD_CELL / 2 : TRI_R / 2;
        const cx = M[0] + N[0] * r, cz = M[1] + N[1] * r;
        const dd = (cx - aim.x) * (cx - aim.x) + (cz - aim.z) * (cz - aim.z);
        if (dd <= SNAP_JOIN2)
          snaps.push({ slot: { type, x: cx, z: cz, yaw: snapYaw(type, target, f.yaw), snapTo: f.id }, dist: dd });
      }
    }
    snaps.sort((a, b) => a.dist - b.dist);
    for (const sn of snaps) push(sn.slot, true);
    // Free placement: the preview follows the aim, rotated with the view so a
    // triangle always points away from the player and a square stays aligned.
    const v = viewYaw();
    push({ type, x: aim.x, z: aim.z, yaw: type === 'foundation_tri' ? v - Math.PI / 2 : -v });
  } else if (IS_WALL(type)) {
    // Foundation edges (the ground storey).
    for (const f of BUILD.pieces) {
      if (f.type !== 'foundation_sq' && f.type !== 'foundation_tri') continue;
      const edges = polyEdges(foundationPoly(f.type, f.x, f.z, f.yaw));
      for (let e = 0; e < edges.length; e++) {
        if (near(edges[e].mid[0], edges[e].mid[1])) push({ type, fid: f.id, e });
      }
    }
    // Floor edges (upper storeys): the same edge sockets a foundation gives,
    // seated on the slab top â€” this is what lets a building grow past one
    // storey instead of being stuck with walls only on foundations.
    for (const p of BUILD.pieces) {
      if (!IS_FLOOR(p.type) || !p.d) continue;
      const edges = polyEdges(p.d.poly);
      for (let e = 0; e < edges.length; e++) {
        if (near(edges[e].mid[0], edges[e].mid[1])) push({ type, sup: p.id, e });
      }
    }
    // Wall tops: the next storey stacks straight up on an existing wall.
    for (const p of BUILD.pieces) {
      if (!IS_WALL(p.type) || !p.d) continue;
      if (near(p.d.mid[0], p.d.mid[1])) push({ type, sup: p.id });
    }
  } else if (IS_FLOOR(type)) {
    // A floor placed over a foundation is that foundation's elevated slab;
    // aiming inside the footprint makes it the preferred join.
    for (const f of BUILD.pieces) {
      if (!IS_FOUND(f.type)) continue;
      if (!near(f.x, f.z)) continue;
      // Aiming inside a foundation's footprint means the slab it carries is
      // the join the player meant, so it outranks the free slot below.
      const over = pointInPoly([aim.x, aim.z], foundationPoly(f.type, f.x, f.z, f.yaw));
      push({ type, fid: f.id }, over);
    }
    // Floors also snap edge-flush to other floors. Every edge-adjacent slot
    // around the slab underfoot is offered (so the player can extend the
    // platform in any direction they face); other built floors within reach
    // can supply the next free tile along an already larger platform.
    const ctx2 = (BUILD_REACH + BUILD_CELL * 2) * (BUILD_REACH + BUILD_CELL * 2);
    const { underfoot, others } = floorJoinAnchors();
    for (const p of underfoot)
      for (const slot of floorJoinSlots(type, p)) push(slot, true);
    for (const p of others) {
      if (!near(p.x, p.z) && (p.x - pos.x) ** 2 + (p.z - pos.z) ** 2 > ctx2) continue;
      for (const slot of floorJoinSlots(type, p)) push(slot, true);
    }
  } else if (type === 'l_stairs' || type === 'u_stairs') {
    // L/U stairs seat on the walking surface of a square foundation or square
    // floor only â€” never a triangular tile or bare ground. Aim inside a
    // support top and the slot snaps to that tile: the piece centres itself on
    // the support centre in computePlacement, and the yaw is the support's own
    // yaw offset by the quarter turns cycled with R. Stacked supports (a floor
    // over a foundation) resolve to the topmost surface under the aim.
    const rot = BUILD.stairRot * (Math.PI / 2);
    let best = null;
    for (const p of BUILD.pieces) {
      if (!IS_SUPPORT_TOP(p.type) || !p.d) continue;
      const topPoly = p.type === 'foundation_sq' ? foundationPoly(p.type, p.x, p.z, p.yaw) : p.d.poly;
      if (!pointInPoly([aim.x, aim.z], topPoly)) continue;
      if (!best || p.maxY > best.maxY + 1e-6) best = p;
    }
    if (best) push({ type, sup: best.id, x: best.x, z: best.z, yaw: best.yaw + rot }, true);
  } else if (type === 'stairs') {
    for (const f of BUILD.pieces) {
      if (f.type !== 'foundation_sq' && f.type !== 'foundation_tri') continue;
      const edges = polyEdges(foundationPoly(f.type, f.x, f.z, f.yaw));
      for (let e = 0; e < edges.length; e++) {
        if (!wallOrStairOnEdge(f, e) && near(edges[e].mid[0], edges[e].mid[1]))
          push({ type, fid: f.id, e });
      }
    }
  }
  const distOf = (c) => {
    const d = c.d || {};
    const px = d.mid ? d.mid[0] : d.cx, pz = d.mid ? d.mid[1] : d.cz;
    return (px - aim.x) * (px - aim.x) + (pz - aim.z) * (pz - aim.z);
  };
  out.sort((a, b) => {
    // A valid join outranks the free slot even when the free one is closer,
    // because snapping to the neighbour edge is what the player meant to do;
    // everything else falls back to nearest-first.
    const sa = a.ok && a.snap ? 0 : 1, sb = b.ok && b.snap ? 0 : 1;
    if (sa !== sb) return sa - sb;
    return distOf(a) - distOf(b);
  });
  return out;
}

// Entry distance of a world-space ray into a yaw-oriented box, or null when
// the ray misses it. Origin inside the box returns 0. Used to ask which piece
// outlines the player is actually looking through.
function rayOBBEntry(o, dir, cx, cy, cz, hx, hy, hz, yaw) {
  const cs = Math.cos(yaw), sn = Math.sin(yaw);
  const dx = o.x - cx, dy = o.y - cy, dz = o.z - cz;
  const ox = dx * cs - dz * sn, oz = dx * sn + dz * cs;
  const rx = dir.x * cs - dir.z * sn, ry = dir.y, rz = dir.x * sn + dir.z * cs;
  let tMin = 0, tMax = Infinity;
  for (const [p, r, h] of [[ox, rx, hx], [dy, ry, hy], [oz, rz, hz]]) {
    if (Math.abs(r) < 1e-9) {
      if (p < -h || p > h) return null;
      continue;
    }
    let a = (-h - p) / r, b = (h - p) / r;
    if (a > b) { const s = a; a = b; b = s; }
    if (a > tMin) tMin = a;
    if (b < tMax) tMax = b;
    if (tMin > tMax) return null;
  }
  return tMax >= 0 ? tMin : null;
}

const _lookO = new THREE.Vector3(), _lookD = new THREE.Vector3();

// ---- gaze-only placement outline -------------------------------------
// The outline is chosen from the current piece and the direction the camera
// is actually looking, never by cycling a list:
//   * walls/window walls/doorway walls: every socket is tested as its exact
//     oriented wall volume. Only the volumes the centre view ray passes
//     through (and which are not hidden behind existing geometry) survive.
//     Looking at the top of a wall therefore hits that wall's next-storey
//     socket, not a foundation edge behind/below it.
//   * L/U stairs: a square support is aimed when the view ray either lands on
//     its top surface or enters the stair's tile volume from outside. This
//     works whether the aimed tile is the one underfoot or the neighbour in
//     front; nothing behind the camera or hidden under a stacked support is
//     offered.
//   * foundations/floors: the aimed ground point still anchors the existing
//     snap/free candidates, filtered to those in front of the camera.
// Valid aimed candidates outrank blocked ones, then the nearest along the
// view ray (or nearest the aim for ground-placed pieces) supplies the outline.
function lookCandidatesFor(type, aim) {
  const o = _lookO.copy(camera.position);
  camera.getWorldDirection(_lookD);
  const ray = new THREE.Raycaster(o, _lookD, 0, BUILD_REACH + 4);
  const sceneHit = ray.intersectObjects(BUILD.pieces.map((p) => p.group), true);
  const hitDist = sceneHit.length ? sceneHit[0].distance : Infinity;
  const reach2 = BUILD_REACH * BUILD_REACH;
  const markReach = (c) => {
    const d = c.d || {};
    const px = d.cx != null ? d.cx : (d.mid ? d.mid[0] : c.slot.x);
    const pz = d.cz != null ? d.cz : (d.mid ? d.mid[1] : c.slot.z);
    if (px != null && pz != null &&
        (px - pos.x) * (px - pos.x) + (pz - pos.z) * (pz - pos.z) > reach2) {
      c.ok = false; c.reason = 'too far';
    }
    return c;
  };
  let out = [];

  if (IS_WALL(type)) {
    // Generate every wall-family socket around the player, then let the ray
    // pick the one being looked at.
    const here = new THREE.Vector3(pos.x, groundAt(pos.x, pos.z), pos.z);
    for (const c of candidatesFor(type, here)) {
      const d = c.d;
      if (!d || !d.mid) continue;
      const halfH = (d.top - d.base) / 2;
      const t = rayOBBEntry(o, _lookD, d.mid[0], d.base + halfH, d.mid[1],
        BUILD_CELL / 2 + 0.04, halfH + 0.04, WALL_T / 2 + 0.05, d.yaw);
      if (t === null || t > hitDist + 0.15) continue;
      c.lookT = t;
      out.push(markReach(c));
    }
    out.sort((a, b) => ((a.ok ? 0 : 1) - (b.ok ? 0 : 1)) || (a.lookT - b.lookT));
    // The outline is always the closest *placeable* aimed socket. Only when
    // every aimed socket is blocked do we keep a red invalid outline for
    // feedback (an occupied wall-top's duplicate ghost below it is discarded
    // in the normal case because the upper socket is valid).
    const valid = out.filter((c) => c.ok);
    return valid.length ? valid : out;
  }

  if (type === 'l_stairs' || type === 'u_stairs') {
    const rot = BUILD.stairRot * (Math.PI / 2);
    const half = BUILD_CELL / 2;
    for (const p of BUILD.pieces) {
      if (!IS_SUPPORT_TOP(p.type) || !p.d) continue;
      const cx = p.d.cx, cz = p.d.cz, top = p.maxY, yaw = p.yaw;
      // A support buried directly under another support is not the surface
      // being looked at (the upper floor hides it).
      if (BUILD.pieces.some((q) => q !== p && IS_SUPPORT_TOP(q.type) && q.d &&
          q.maxY > top + 1e-4 && Math.abs(q.d.cx - cx) < 1e-3 && Math.abs(q.d.cz - cz) < 1e-3)) continue;
      const cs = Math.cos(yaw), sn = Math.sin(yaw);
      // Top-surface hit.
      let topT = null;
      if (Math.abs(_lookD.y) > 1e-8) {
        const t = (top - o.y) / _lookD.y;
        if (t > 1e-6) {
          const px = o.x + _lookD.x * t, pz = o.z + _lookD.z * t;
          const rx = px - cx, rz = pz - cz;
          if (Math.abs(rx * cs - rz * sn) <= half && Math.abs(rx * sn + rz * cs) <= half) topT = t;
        }
      }
      // Exterior ray entering the stair/prism volume over this support.
      const dx = o.x - cx, dz = o.z - cz;
      const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
      const originInside = Math.abs(lx) < half - 1e-5 && Math.abs(lz) < half - 1e-5 &&
        o.y > top + 1e-4 && o.y < top + WALL_H - 1e-4;
      let t = null;
      if (originInside) {
        if (topT !== null) t = topT;
      } else {
        const entry = rayOBBEntry(o, _lookD, cx, top + WALL_H / 2, cz,
          half, WALL_H / 2, half, yaw);
        if (entry !== null) t = entry;
        if (topT !== null && (t === null || topT < t)) t = topT;
      }
      if (t === null || t > hitDist + 0.2) continue;
      const slot = { type, sup: p.id, x: p.d.x, z: p.d.z, yaw: yaw + rot };
      const v = validateSlot(slot);
      out.push(markReach({ slot, d: v.d, ok: v.ok, reason: v.reason, snap: true, lookT: t }));
    }
    out.sort((a, b) => ((a.ok ? 0 : 1) - (b.ok ? 0 : 1)) || (a.lookT - b.lookT));
    const valid = out.filter((c) => c.ok);
    return valid.length ? valid : out;
  }

  if (IS_FLOOR(type)) {
    // Aimed foundation slabs keep their existing snap priority. Otherwise a
    // valid edge-flush floor-to-floor join in front of the player wins:
    // first around the actual slab underfoot, then around other built floors
    // (which lets a multi-tile platform grow at its forward frontier). A free
    // mid-air tile is never offered.
    const footIds = new Set(floorJoinAnchors().underfoot.map((p) => p.id));
    let fx = _lookD.x, fz = _lookD.z;
    const fl = Math.hypot(fx, fz);
    if (fl > 1e-6) { fx /= fl; fz /= fl; }
    else { fx = -Math.sin(headYaw); fz = -Math.cos(headYaw); }
    const rx = -fz, rz = fx;
    for (const c of candidatesFor(type, aim)) {
      const d = c.d || {};
      const px = d.cx != null ? d.cx : c.slot.x, pz = d.cz != null ? d.cz : c.slot.z;
      if (px == null || pz == null) continue;
      if ((px - o.x) * _lookD.x + (pz - o.z) * _lookD.z <= 0) continue;
      let tier = 0, lateral = 0, along = 0, align = 0, aimDist = 0, aimX = aim.x, aimZ = aim.z;
      if (c.slot.snapFloor != null) {
        const anchor = pieceById(c.slot.snapFloor);
        if (!anchor) continue;
        const ux0 = px - anchor.x, uz0 = pz - anchor.z;
        const ul = Math.hypot(ux0, uz0) || 1;
        align = (ux0 * fx + uz0 * fz) / ul;
        // Only the anchor edges facing the gaze are candidates for a placement
        // "in front" of the player; never silently choose an edge behind or
        // square to the side of the look direction.
        if (align <= 0.15) continue;
        const relx = px - pos.x, relz = pz - pos.z;
        along = relx * fx + relz * fz;
        lateral = Math.abs(relx * rx + relz * rz);
        if (footIds.has(anchor.id)) tier = 1;       // the slab underfoot
        else if (IS_FLOOR(anchor.type)) tier = 2;    // other floors' forward edges
        else continue;                               // foundations only when underfoot
        // The old ranking used only horizontal view heading, so standing off
        // centre and looking diagonally could snap to the wrong side of the
        // tile even though the reticle clearly aimed at another valid edge.
        // Intersect the actual centre ray with this candidate's floor-top
        // plane and score by distance from that aimed point to its footprint.
        // Inside the footprint means zero (the reticle is literally on the
        // tile that would be placed).
        if (_lookD.y < -1e-4) {
          const tt = (d.top - o.y) / _lookD.y;
          if (tt > 1e-6) { aimX = o.x + _lookD.x * tt; aimZ = o.z + _lookD.z * tt; }
        }
        const poly = d.poly || (anchor.d && anchor.d.poly);
        if (poly) {
          if (!pointInPoly([aimX, aimZ], poly)) {
            const [qx, qz] = closestOnPoly(poly, aimX, aimZ);
            aimDist = Math.hypot(aimX - qx, aimZ - qz);
          }
        } else aimDist = Math.hypot(px - aimX, pz - aimZ);
      } else {
        // Floor slab carried by a foundation: aimed (snap) beats merely nearby.
        tier = c.snap ? 0 : 3;
        lateral = Math.hypot(px - aim.x, pz - aim.z);
        along = lateral;
      }
      markReach(c);
      c._floorTier = tier; c._floorLateral = lateral; c._floorAlong = along; c._floorAlign = align;
      c._floorAimDist = aimDist; c._floorAimX = aimX; c._floorAimZ = aimZ;
      out.push(c);
    }
    out.sort((a, b) => {
      const va = a.ok ? 0 : 1, vb = b.ok ? 0 : 1;
      if (va !== vb) return va - vb;
      const as = a.slot.snapFloor != null ? 1 : 0, bs = b.slot.snapFloor != null ? 1 : 0;
      if (as !== bs) return as - bs; // aimed foundation-slab ceiling stays preferred
      if (as === 1) {
        // Edge-join candidates: the reticle's actual aimed plane point decides
        // which valid tile is selected, regardless of which anchor owns it or
        // which cardinal direction merely has the larger heading dot product.
        if (Math.abs(a._floorAimDist - b._floorAimDist) > 1e-3) return a._floorAimDist - b._floorAimDist;
        // Equidistant (e.g. aiming exactly at a corner): prefer the tile more
        // directly ahead, then the slab actually underfoot.
        if (Math.abs(a._floorAlign - b._floorAlign) > 1e-6) return b._floorAlign - a._floorAlign;
        if (a._floorTier !== b._floorTier) return a._floorTier - b._floorTier;
      } else if (Math.abs(a._floorLateral - b._floorLateral) > 1e-3) {
        return a._floorLateral - b._floorLateral;
      }
      if (Math.abs(a._floorAlong - b._floorAlong) > 1e-3) return a._floorAlong - b._floorAlong;
      return a._floorLateral - b._floorLateral;
    });
    const valid = out.filter((c) => c.ok);
    return valid.length ? valid : out;
  }

  // Foundations: existing aim-anchored candidates, but keep only spots in
  // front of the camera. Stable valid-first ordering preserves the edge-snap
  // priority candidatesFor already computed.
  for (const c of candidatesFor(type, aim)) {
    const d = c.d || {};
    const px = d.cx != null ? d.cx : c.slot.x, pz = d.cz != null ? d.cz : c.slot.z;
    if (px == null || pz == null) continue;
    if ((px - o.x) * _lookD.x + (pz - o.z) * _lookD.z <= 0) continue;
    out.push(markReach(c));
  }
  out.sort((a, b) => (a.ok ? 0 : 1) - (b.ok ? 0 : 1));
  const valid = out.filter((c) => c.ok);
  return valid.length ? valid : out;
}

// ---- aim point (screen centre, ground-marched) ----------------------
function buildAimPoint() {
  return screenToGround(window.innerWidth / 2, window.innerHeight / 2);
}

// ---- ghost preview --------------------------------------------------
function rebuildGhostFor(d) {
  if (BUILD.ghost) { buildGroup.remove(BUILD.ghost); BUILD.ghost = null; }
  const g = new THREE.Group();
  buildPieceInto(d, g, [], [], true);
  buildGroup.add(g);
  BUILD.ghost = g;
}

function updateGhost() {
  if (BUILD.mode !== 'build' || !BUILD.piece) {
    if (BUILD.ghost) { buildGroup.remove(BUILD.ghost); BUILD.ghost = null; }
    BUILD.ghostKey = '';
    updateBuildBar(null);
    return;
  }
  const aim = buildAimPoint();
  BUILD.aim.copy(aim);
  // Placement follows the gaze only: the list contains aimed spots, already
  // nearest-first, and the first one is always the outline. There is no
  // independent candidate index to cycle.
  BUILD.candidates = lookCandidatesFor(BUILD.piece, aim);
  BUILD.candIndex = 0;
  const cand = BUILD.candidates[0];
  if (!cand || !cand.d) {
    if (BUILD.ghost) { buildGroup.remove(BUILD.ghost); BUILD.ghost = null; }
    BUILD.ghostKey = '';
    updateBuildBar(cand || null);
    return;
  }
  const d = cand.d;
  // Foundation previews never rebuild geometry: their transforms are live
  // below, so the mesh always sits on the terrain under the aim and spins with
  // the view. Attached pieces rebuild when their support's edge data changes.
  // Every visual/geometry-affecting placement field belongs in the rebuild
  // signature. In particular floors snapped to two different edges/anchors
  // share fid/sup/yaw/top; omitting cx/cz left the OLD ghost on screen even
  // after the aimed candidate (and actual commit target) changed.
  const sig = IS_FOUND(d.type) ? d.type
    : [d.type, d.sup ?? '', d.fid ?? '', d.snapFloor ?? '', d.e ?? '', d.x ?? '', d.z ?? '',
       d.cx ?? '', d.cz ?? '', d.yaw, d.base ?? '', d.top ?? ''].join(',');
  if (sig !== BUILD.ghostKey) {
    BUILD.ghostKey = sig;
    rebuildGhostFor(d);
  }
  if (IS_FOUND(d.type) && BUILD.ghost) {
    const m = BUILD.ghost.children[0];
    const h = d.top - d.bottom;
    if (d.type === 'foundation_sq') {
      m.rotation.y = d.yaw;
      m.scale.set(BUILD_CELL, h, BUILD_CELL);
      m.position.set(d.cx, (d.top + d.bottom) / 2, d.cz);
    } else {
      m.rotation.y = -d.yaw;
      m.scale.set(1, h, 1);
      m.position.set(d.x, d.bottom, d.z);
    }
  }
  buildGhostMat.color.setHex(cand.ok ? 0x3dff88 : 0xff4455);
  updateBuildBar(cand);
}

// ---- radial menu ----------------------------------------------------
const radialEl = document.getElementById('radial');
const radialFxEl = document.getElementById('radialfx');
const radialCursorEl = document.getElementById('radial-cursor');
const buildbarEl = document.getElementById('buildbar');

function positionRadialCursor() {
  if (!radialCursorEl) return;
  // The arrow tip is the hotspot: SVG path tip sits at (2, 1) in its box.
  radialCursorEl.style.left = (mouse.x - 2) + 'px';
  radialCursorEl.style.top = (mouse.y - 1) + 'px';
}

function buildRadial() {
  if (!radialEl || !radialFxEl) return;
  radialEl.innerHTML = '';
  radialFxEl.innerHTML =
    '<div class="ring"></div>' +
    '<div class="hub"><div class="ic"></div><div class="nm"></div><div class="ds"></div></div>';
  BUILD_PIECES.forEach((p, k) => {
    const w = document.createElement('div');
    w.className = 'wedge';
    w.dataset.idx = String(k);
    // 0 at top, clockwise. The box centre lands at atan2 angle (36k - 90)Â°,
    // which is exactly what radialWedge() maps a free cursor onto. The icon
    // counter-rotates to stay upright; the selection plate keeps the wedge's
    // rotated frame so it flares outward like a ring sector.
    const ang = k * 36;
    w.innerHTML =
      '<div class="plate"></div>' +
      '<span class="ic" style="transform:rotate(' + (-ang) + 'deg)">' + pieceIcon(p.id) + '</span>' +
      '<span class="lbl">' + p.name + '</span>';
    w.style.transform = 'rotate(' + ang + 'deg) translateY(-280px)';
    radialEl.appendChild(w);
  });
  updateHubUI();
}
buildRadial();

// The hub shows the piece under the cursor (or the current piece while the
// menu is closed): big pictogram, name and a one-line description.
function updateHubUI() {
  if (!radialFxEl) return;
  const p = (BUILD.radialOpen ? BUILD_PIECES[BUILD.radialHi] : null) ||
    BUILD_PIECES.find((q) => q.id === BUILD.piece) || BUILD_PIECES[0];
  radialFxEl.querySelector('.hub .ic').innerHTML = pieceIcon(p.id);
  radialFxEl.querySelector('.hub .nm').textContent = p.name;
  radialFxEl.querySelector('.hub .ds').textContent = p.desc || '';
}

// The highlighted wedge is the one under the free mouse cursor: while the menu
// is up the pointer lock is released, so raw client coordinates map straight
// onto the ten 36 degree sectors around the screen centre.
function radialWedge() {
  const cx = window.innerWidth / 2, cy = window.innerHeight / 2;
  const dx = mouse.x - cx, dy = mouse.y - cy;
  // The cursor always opens in the middle of the hub; the hub itself selects
  // nothing. A wedge only becomes active once the cursor leaves the hub.
  const hub = radialFxEl && radialFxEl.querySelector('.hub');
  const hubR = hub ? hub.getBoundingClientRect().width / 2 : 100;
  if (Math.hypot(dx, dy) < hubR) return -1;
  const k = Math.round((Math.atan2(dy, dx) * 180 / Math.PI + 90) / 36);
  return ((k % 10) + 10) % 10;
}

function openRadial() {
  if (BUILD.mode !== 'build' || !radialEl || BUILD.radialOpen) return;
  setSoftLock(false);
  BUILD.radialOpen = true;
  // Every opening starts the radial pointer at the exact screen/radial centre.
  mouse.x = window.innerWidth / 2;
  mouse.y = window.innerHeight / 2;
  BUILD.radialHi = -1;
  radialEl.style.display = 'flex';
  if (radialFxEl) radialFxEl.style.display = 'block';
  if (radialCursorEl) radialCursorEl.style.display = 'block';
  document.body.classList.add('radial-open');
  positionRadialCursor();
  updateRadialHighlight();
  // Deliberately keep native pointer lock: the visible arrow above is drawn at
  // the virtual pointer, and releasing RMB resumes camera look with zero gap.
  syncOverlay();
}

// Right-button release selects whatever wedge the cursor is on at that exact
// moment. apply=false is only for cancelling with Esc. A left click is never
// needed (and does not select) while the ring is held open.
function closeRadial(apply = true, relock = true) {
  if (!BUILD.radialOpen) return;
  BUILD.radialOpen = false;
  radialEl.style.display = 'none';
  if (radialFxEl) radialFxEl.style.display = 'none';
  if (radialCursorEl) radialCursorEl.style.display = 'none';
  for (const w of radialEl.children) w.classList.remove('hi');
  document.body.classList.remove('radial-open');
  if (apply && BUILD.radialHi >= 0 && BUILD.radialHi < BUILD_PIECES.length) setPiece(BUILD_PIECES[BUILD.radialHi].id);
  updateHubUI();
  // A normal radial already owns native pointer lock, so nothing needs to be
  // re-requested here. Only recover a genuinely unlocked/fallback state.
  if (relock && !locked) requestLock();
}

function updateRadialHighlight() {
  if (!radialEl || !BUILD.radialOpen) return;
  BUILD.radialHi = radialWedge();
  const wedges = radialEl.children;
  for (let k = 0; k < wedges.length; k++) wedges[k].classList.toggle('hi', k === BUILD.radialHi);
  updateHubUI();
}

// ---- mode + piece selection -----------------------------------------
function enterBuildMode() {
  if (BUILD.mode === 'build') return;
  BUILD.mode = 'build';
  if (!BUILD.piece) BUILD.piece = 'foundation_sq';
  BUILD.ghostKey = '';
  if (buildbarEl) buildbarEl.style.display = 'block';
}

function exitBuildMode() {
  if (BUILD.mode !== 'build') return; // safe at load: BUILD.mode is null
  BUILD.mode = null;
  BUILD.radialOpen = false;
  if (radialEl) radialEl.style.display = 'none';
  if (radialFxEl) radialFxEl.style.display = 'none';
  if (radialCursorEl) radialCursorEl.style.display = 'none';
  document.body.classList.remove('radial-open');
  if (BUILD.ghost) { buildGroup.remove(BUILD.ghost); BUILD.ghost = null; }
  BUILD.ghostKey = '';
  if (buildbarEl) buildbarEl.style.display = 'none';
}

function setPiece(id) {
  if (!BUILD_BY_ID[id]) return;
  BUILD.piece = id;
  BUILD.ghostKey = '';
  BUILD.candIndex = 0;
  updateBuildBar(null);
}

function cyclePiece(dir) {
  if (BUILD.mode !== 'build') return;
  let idx = -1;
  for (let k = 0; k < BUILD_PIECES.length; k++) if (BUILD_PIECES[k].id === BUILD.piece) idx = k;
  if (idx < 0) idx = 0;
  const n = BUILD_PIECES.length;
  setPiece(BUILD_PIECES[((idx + dir) % n + n) % n].id);
}

// Kept as a debug/API no-op for compatibility. Placement sockets are never
// cycled: updateGhost always outlines the best spot the player is looking at,
// so turning the view is the only way to move to a different socket.
function cycleCandidate(dir) {
  return;
}

function placeFromAim() {
  if (BUILD.mode !== 'build') return;
  const cand = BUILD.candidates[BUILD.candIndex];
  if (!cand || !cand.ok) return;
  const r = commitSlot(Object.assign({}, cand.slot));
  if (r.ok) BUILD.ghostKey = '';
}

// ---- HUD ------------------------------------------------------------
function updateBuildBar(cand) {
  if (!buildbarEl) return;
  if (BUILD.mode !== 'build') { buildbarEl.style.display = 'none'; return; }
  buildbarEl.style.display = 'block';
  let html = '<b>' + pieceName(BUILD.piece) + '</b>';
  if (cand) html += cand.ok ? ' <span class="ok">âœ“ valid</span>' : ' <span class="no">âœ— ' + cand.reason + '</span>';
  html += ' <span class="hint">hold RMB: pieces (release to pick) Â· R rotate stairs Â· LMB place Â· X remove Â· Esc exit</span>';
  buildbarEl.innerHTML = html;
}

// ---- input listeners ------------------------------------------------
document.addEventListener('keydown', (e) => {
  if (BUILD.mode !== 'build' || chatOpen) return;
  if (e.code === 'KeyR' && !BUILD.radialOpen) {
    // With the building plan in hand, R rotates the selected piece only when
    // it is not rotationally symmetric. U/L stairs get a quarter turn; every
    // other piece ignores R. The radial menu now lives on held right mouse.
    if ((BUILD.piece === 'l_stairs' || BUILD.piece === 'u_stairs') && !e.repeat) {
      BUILD.stairRot = (BUILD.stairRot + 1) % 4;
    }
    e.preventDefault();
    return;
  }
  if (BUILD.radialOpen) {
    // Esc cancels the menu without picking; Q/X stay inert while it is up.
    if (e.code === 'Escape') { closeRadial(false); e.preventDefault(); }
    return;
  }
  if (e.code === 'KeyQ') { e.preventDefault(); } // sockets follow gaze only
  else if (e.code === 'KeyX') { removeAimed(); e.preventDefault(); }
  else if (e.code === 'Escape') { exitBuildMode(); e.preventDefault(); }
});

renderer.domElement.addEventListener('mousedown', (e) => {
  if (BUILD.mode !== 'build' || chatOpen) return;
  if (BUILD.radialOpen) {
    // While the ring is held open, clicks do not pick or close it: piece
    // selection happens on the right-button release itself.
    e.preventDefault();
    return;
  }
  if (e.button === 2) {
    // Hold RMB: opening always starts with the cursor at the hub centre.
    openRadial();
    e.preventDefault();
    return;
  }
  if (e.button === 0) { placeFromAim(); e.preventDefault(); }
});
window.addEventListener('mouseup', (e) => {
  if (e.button === 2 && BUILD.radialOpen) {
    updateRadialHighlight(); // sample the wedge under the cursor at release
    closeRadial(true);
    e.preventDefault();
  }
});
window.addEventListener('blur', () => { if (BUILD.radialOpen) closeRadial(false); });
window.addEventListener('contextmenu', (e) => e.preventDefault());
renderer.domElement.addEventListener('wheel', (e) => {
  if (BUILD.mode === 'build' && !BUILD.radialOpen) {
    e.preventDefault();
  }
}, { passive: false });

// ---- per-frame update ----------------------------------------------
function updateBuild(dt) {
  if (BUILD.mode !== 'build') {
    if (BUILD.ghost) { buildGroup.remove(BUILD.ghost); BUILD.ghost = null; BUILD.ghostKey = ''; }
    if (buildbarEl) buildbarEl.style.display = 'none';
    return;
  }
  updateGhost();
  if (BUILD.radialOpen) updateRadialHighlight();
}

// ---- debug API (window.__island.build) -----------------------------
const buildAPI = {
  get mode() { return BUILD.mode; },
  get pieces() { return BUILD.pieces; },
  get selectedPiece() { return BUILD.piece; },
  get level() { return BUILD.level; },
  get candidates() { return BUILD.candidates; },
  get ghost() { return BUILD.ghost; },
  get radialOpen() { return BUILD.radialOpen; },
  get radialHi() { return BUILD.radialHi; },
  get pointer() { return { x: mouse.x, y: mouse.y }; },
  get stairRot() { return BUILD.stairRot; },
  set stairRot(v) { BUILD.stairRot = ((v % 4) + 4) % 4; },
  get candIndex() { return BUILD.candIndex; },
  set candIndex(v) { BUILD.candIndex = v; },
  setPiece, cyclePiece, cycleCandidate,
  placeAt: (type, slot) => commitSlot(slot),
  validate: (slot) => validateSlot(slot),
  placeFromAim,
  remove: removeAimed,
  removePieceById: (id) => {
    const p = BUILD.pieces.find((q) => q.id === id);
    if (!p) return false;
    removePiece(p);
    return true;
  },
  enterBuild: enterBuildMode,
  exitBuild: exitBuildMode,
  openRadial, closeRadial,
  clearAll: () => { while (BUILD.pieces.length) removePiece(BUILD.pieces[0]); },
  count: () => BUILD.pieces.length,
  socketsAt: (x, z) => {
    const aim = new THREE.Vector3(x, groundAt(x, z), z);
    return candidatesFor(BUILD.piece || 'foundation_sq', aim);
  },
};

// ============================================================
// ---------------- Deployables ----------------
// ============================================================
// Deployables are a separate item category from building pieces. They are
// never listed in the building plan's radial menu: equipping one of these
// items shows its own world-relative placement preview. Doors snap only into
// the opening of an existing wall_doorway building piece.
const DOOR_ANIM_TIME = 0.5;      // seconds from closed to fully open, and back
const DOOR_OPEN_ANGLE = Math.PI * 0.58; // swing about the hinge when fully open
const DOOR_PANEL_W = 1.42, DOOR_PANEL_H = 2.04, DOOR_PANEL_T = 0.09;
const DOOR_HINGE_X = -0.71;
const DOOR_REACH = 4.0;
const doorWoodMat = new THREE.MeshStandardMaterial({ color: 0x9a6438, roughness: 0.92 });
const doorWoodDarkMat = new THREE.MeshStandardMaterial({ color: 0x6f4424, roughness: 0.95 });
const doorIronMat = new THREE.MeshStandardMaterial({ color: 0x343b44, roughness: 0.55, metalness: 0.55 });
const doorBrassMat = new THREE.MeshStandardMaterial({ color: 0xd2a34a, roughness: 0.4, metalness: 0.6 });
for (const m of [doorWoodMat, doorWoodDarkMat, doorIronMat, doorBrassMat]) capFog(m);
const doorKnobGeo = new THREE.SphereGeometry(0.055, 12, 8);

// World container for placed deployables. The ghost lives separately and is
// rendered with the same translucent green/red material as building previews.
const deployGroup = new THREE.Group();
deployGroup.name = 'deployables';
scene.add(deployGroup);
const DEPLOY = {
  placed: [],       // deployed records (doors now, more kinds can share this list)
  nextId: 1,
  preview: null,    // current snapped candidate descriptor, or null
  ghost: null,      // preview Group
  ghostKind: '',
};

// ---- Clay furnace: dimensions, fuel/smelt chemistry and deterministic tick --
// A furnace is 1/3 of the 3 m wall module wide (1.00 m), so three fit across a
// foundation/floor and nine fit in the 3x3 m square cell (a 1x1 build room).
const FURNACE_WIDTH = BUILD_CELL / 3;              // 1.00 m
const FURNACE_GRID = FURNACE_WIDTH;                // lattice pitch for 3 x 3 placements
const FURNACE_HEIGHT = 1.405;
const FURNACE_COLLIDER_RADIUS = 0.46;
const FURNACE_REACH = 8.0;
const FURNACE_WOOD_CAPACITY = MAX_STACK;            // one stack = 1000 wood
const FURNACE_BURN_SECONDS = 30 * 60;              // 1000 wood lasts exactly 30 minutes
const FURNACE_WOOD_PER_SECOND = FURNACE_WOOD_CAPACITY / FURNACE_BURN_SECONDS; // 5/9 wood/s
const FURNACE_CHARCOAL_FROM_FULL = 800;            // always produced while wood burns
const FURNACE_CHARCOAL_PER_WOOD = FURNACE_CHARCOAL_FROM_FULL / FURNACE_WOOD_CAPACITY; // 0.8
const FURNACE_ORE_KINDS = ['metal_ore', 'sulfur_ore', 'high_quality_metal_ore'];
const FURNACE_OUTPUT_KINDS = ['metal', 'high_quality_metal', 'sulfur', 'charcoal'];
// 1000 wood (= 1800 furnace-seconds) makes exactly the listed amount of each
// refined product when smelted alone. The per-item time follows directly:
//   sulfur 1800/1200 = 1.5 s, metal 1800/600 = 3 s, high-quality 1800/200 = 9 s.
const FURNACE_RECIPES = {
  metal_ore: { input: 'metal_ore', output: 'metal', perFullFuel: 600, burnSecondsPerItem: FURNACE_BURN_SECONDS / 600 },
  sulfur_ore: { input: 'sulfur_ore', output: 'sulfur', perFullFuel: 1200, burnSecondsPerItem: FURNACE_BURN_SECONDS / 1200 },
  high_quality_metal_ore: { input: 'high_quality_metal_ore', output: 'high_quality_metal', perFullFuel: 200, burnSecondsPerItem: FURNACE_BURN_SECONDS / 200 },
};
const FURNACE_SMELT_TIME = Object.fromEntries(Object.entries(FURNACE_RECIPES).map(([k, r]) => [k, r.burnSecondsPerItem]));
const FURNACE_SIM_STEP = 0.25; // seconds; deterministic small integration slices
const FURNACES = []; // convenient direct references to every placed furnace record

// A fixed-size pool of real point lights handles the warm glow of burning
// furnaces. It is created once at startup and its lights stay in the scene
// forever (intensity 0 while idle), so the renderer's point-light count never
// changes when furnaces are placed, picked up, equipped or toggled. Before
// this pool, adding one furnace light changed the light count and forced
// Three.js to recompile every lit material in the scene, freezing the frame
// for 0.6-1.2 s on each placement/equip. Each burning furnace's logical
// `model.parts.light` still carries its animated intensity; tickFurnaces
// copies the nearest active ones onto these real lights. The ten nearest
// burning furnaces get dynamic light; any beyond that still show animated
// flames, embers and sprites.
const FURNACE_LIGHT_POOL_SIZE = 10;
const furnaceLightPool = [];
for (let i = 0; i < FURNACE_LIGHT_POOL_SIZE; i++) {
  const light = new THREE.PointLight(0xff9145, 0, 5.4, 1.75);
  light.name = 'furnace-fire-light-pool-' + i;
  light.position.set(0, -1000, 0);
  scene.add(light);
  furnaceLightPool.push(light);
}

// Compile the clay furnace's material variants once during startup, against
// the final fixed light setup, instead of on the first equip or placement.
// Without this warm-up the first furnace viewmodel/world copy still compiles
// its own shaders in the first rendered frame, which is the other half of the
// old equip/place hitch. A throwaway warm-up scene uses the very same
// material factory as live models; renderer.compile() gathers lights from the
// live scene and compiles every material variant here. The scene is dropped
// immediately afterwards, so none of these objects enter gameplay.
{
  const warmScene = new THREE.Scene();
  warmScene.add(buildFurnaceModel({ scale: 1 }).root);
  const warmViewmodel = buildFurnaceModel({ scale: ITEM_VIEWMODEL_BUILDERS.furnace.scale, withLight: false });
  prepareViewmodelObj(warmViewmodel.root, 10);
  warmScene.add(warmViewmodel.root);
  renderer.compile(warmScene, camera, scene);
}

function isFurnaceOre(id) { return FURNACE_ORE_KINDS.includes(id); }
function furnaceSlotAccepts(kind, id) {
  if (kind === 'fuel') return id === 'wood';
  if (kind === 'ore') return isFurnaceOre(id);
  return false; // output slots are take-only
}
function furnaceOreCount(f, id) {
  let n = 0;
  for (const s of f.ore) if (s && s.id === id) n += s.count;
  return n;
}
function furnaceOutputFree(f, id) {
  let n = 0;
  for (const s of f.output) {
    if (!s) n += MAX_STACK;
    else if (s.id === id) n += Math.max(0, MAX_STACK - s.count);
  }
  return n;
}
function furnaceOutputCanAccept(f, id, amount = 1) { return furnaceOutputFree(f, id) >= amount; }
function addFurnaceOutput(f, id, amount) {
  let left = amount;
  for (const s of f.output) {
    if (left <= 0) break;
    if (s && s.id === id && s.count < MAX_STACK) { const a = Math.min(left, MAX_STACK - s.count); s.count += a; left -= a; }
  }
  for (let i = 0; i < f.output.length && left > 0; i++) {
    if (f.output[i]) continue;
    const a = Math.min(left, MAX_STACK); f.output[i] = { id, count: a }; left -= a;
  }
  return left;
}
function takeFurnaceOre(f, id) {
  for (let i = 0; i < f.ore.length; i++) {
    const s = f.ore[i];
    if (s && s.id === id && s.count > 0) { s.count--; if (s.count <= 0) f.ore[i] = null; return true; }
  }
  return false;
}
function furnaceSecondsOfFuel(f) { return Math.max(0, f.fuel.count) / FURNACE_WOOD_PER_SECOND; }

// Continuous fuel burn with exact single-ore yields:
//   wood burns at 5/9 per second (1000 in 1800 s) and creates 0.8 charcoal per
//   wood burned, independently of ore smelting.
// One furnace has one smelt-time budget per second. Each active ore kind gets
// an equal slice of that budget; its slice fills its own smelt clock at that
// kind's time-per-item (sulfur 1.5 s, metal 3 s, HQ metal 9 s). Thus every
// type keeps its own output-per-wood ratio when mixed, the burn rate (and
// charcoal rate) never changes with the recipe, and two slots holding the same
// ore simply act as one larger stock of that type. Fractional clocks carry
// across ticks and across off/on toggles, so no fuel or partial progress is
// lost and outputs remain integers.
function simulateFurnace(f, seconds) {
  if (!(seconds > 0) || !f.on || f.fuel.count <= 0) return f;
  let remaining = Math.min(seconds, furnaceSecondsOfFuel(f));
  f.blocked = false;
  while (remaining > 1e-10 && f.on && f.fuel.count > 1e-9) {
    const h = Math.min(remaining, FURNACE_SIM_STEP);
    // If charcoal cannot be stored there is nowhere for the by-product to go;
    // pause at this boundary instead of voiding material.
    if (!furnaceOutputCanAccept(f, 'charcoal', 1)) { f.blocked = true; f.stopReason = 'output full'; break; }
    const active = FURNACE_ORE_KINDS.filter((id) =>
      furnaceOreCount(f, id) > 0 && furnaceOutputCanAccept(f, FURNACE_RECIPES[id].output, 1));
    const burn = Math.min(f.fuel.count, FURNACE_WOOD_PER_SECOND * h);
    const t = burn / FURNACE_WOOD_PER_SECOND;
    f.fuel.count -= burn;
    if (f.fuel.count < 1e-8) f.fuel.count = 0;
    f.burnedWood += burn;
    f.burnTime += t;
    // Charcoal by-product — always, whether or not ore is present.
    f.charcoalProgress += burn * FURNACE_CHARCOAL_PER_WOOD;
    const wholeChar = Math.floor(f.charcoalProgress + 1e-7);
    if (wholeChar > 0) {
      if (!furnaceOutputCanAccept(f, 'charcoal', wholeChar)) {
        // Roll this tiny slice back; the furnace will pause next iteration.
        f.fuel.count += burn; f.burnedWood -= burn; f.burnTime -= t; f.charcoalProgress -= burn * FURNACE_CHARCOAL_PER_WOOD;
        f.blocked = true; f.stopReason = 'output full'; break;
      }
      f.charcoalProgress -= wholeChar;
      addFurnaceOutput(f, 'charcoal', wholeChar);
      f.produced.charcoal += wholeChar;
    }
    if (active.length) {
      const share = t / active.length;
      for (const id of active) {
        const recipe = FURNACE_RECIPES[id];
        f.smeltProgress[id] += share;
        while (f.smeltProgress[id] >= recipe.burnSecondsPerItem - 1e-7 && furnaceOreCount(f, id) > 0) {
          if (!furnaceOutputCanAccept(f, recipe.output, 1)) break;
          f.smeltProgress[id] -= recipe.burnSecondsPerItem;
          takeFurnaceOre(f, id);
          addFurnaceOutput(f, recipe.output, 1);
          f.produced[recipe.output]++;
        }
      }
    }
    remaining -= t;
    if (f.fuel.count <= 0) { f.fuel.count = 0; f.on = false; f.stopReason = 'out of wood'; break; }
  }
  // Normalise tiny floating-point crumbs at exact event boundaries.
  if (Math.abs(f.fuel.count) < 1e-7) f.fuel.count = 0;
  if (Math.abs(f.charcoalProgress) < 1e-7) f.charcoalProgress = 0;
  for (const id of FURNACE_ORE_KINDS) if (Math.abs(f.smeltProgress[id]) < 1e-9) f.smeltProgress[id] = 0;
  return f;
}

function tickFurnaces(dt) {
  const burningFurnaces = [];
  for (const f of FURNACES) {
    if (f.on && f.fuel.count <= 0) f.on = false;
    // While connected, the server owns furnace time and sends authoritative
    // state updates; local simulation is only for offline solo play.
    if (dt > 0 && f.on && !(MP && MP.online)) simulateFurnace(f, dt);
    const burning = f.on && f.fuel.count > 0;
    updateFurnaceFire(f.model.parts, burning, dt);
    if (burning) burningFurnaces.push(f);
  }
  // Feed the nearest burning furnaces into the permanent light pool. The pool
  // always has the same lights in the scene; only their position/intensity
  // changes, which never invalidates a shader program.
  if (burningFurnaces.length > 1) {
    burningFurnaces.sort((a, b) =>
      ((a.x - pos.x) ** 2 + (a.z - pos.z) ** 2) - ((b.x - pos.x) ** 2 + (b.z - pos.z) ** 2));
  }
  for (let i = 0; i < furnaceLightPool.length; i++) {
    const light = furnaceLightPool[i], f = burningFurnaces[i];
    if (!f) { light.intensity = 0; light.position.set(0, -1000, 0); continue; }
    const off = f.model.parts.light;
    const sy = Math.sin(f.yaw || 0), cy = Math.cos(f.yaw || 0);
    light.position.set(f.x + sy * 0.57, f.base + 0.43, f.z + cy * 0.57);
    light.intensity = off ? off.intensity : 0;
  }
  if (furnaceOpen) renderFurnaceUI();
}

function furnaceToggle(rec, force) {
  if (!rec || rec.type !== 'furnace') return false;
  const want = force === undefined ? !rec.on : !!force;
  if (want) {
    if (rec.fuel.id !== 'wood' || rec.fuel.count <= 0) return false;
    rec.on = true; rec.stopReason = null; rec.blocked = false;
  } else rec.on = false;
  updateFurnaceFire(rec.model.parts, rec.on && rec.fuel.count > 0, 0);
  if (furnaceOpenRec === rec) renderFurnaceUI();
  if (MP && !applyingRemote) MP.publishFurnace(rec);
  return rec.on;
}

function buildDoorModel(ghost) {
  const root = new THREE.Group();
  root.name = ghost ? 'door-ghost' : 'door';
  const pivot = new THREE.Group();
  pivot.name = 'door-hinge';
  pivot.position.x = DOOR_HINGE_X;
  root.add(pivot);
  root.userData.hinge = pivot;
  const meshes = [];
  const mat = (m) => ghost ? buildGhostMat : m;
  const addBox = (w, h, d, x, y, z, m, rz = 0) => {
    const mesh = new THREE.Mesh(unitBox, mat(m));
    mesh.scale.set(w, h, d);
    mesh.position.set(x, y, z);
    mesh.rotation.z = rz;
    pivot.add(mesh);
    meshes.push(mesh);
    return mesh;
  };
  // Five vertical boards make up the leaf.
  const boards = 5, gap = 0.014;
  const bw = (DOOR_PANEL_W - gap * (boards - 1)) / boards;
  for (let i = 0; i < boards; i++) {
    addBox(bw, DOOR_PANEL_H, DOOR_PANEL_T, i * (bw + gap) + bw / 2, DOOR_PANEL_H / 2 + 0.03, 0,
      i % 2 ? doorWoodDarkMat : doorWoodMat);
  }
  // A dark ledger at the top and bottom plus a diagonal brace.
  addBox(DOOR_PANEL_W, 0.16, 0.125, DOOR_PANEL_W / 2, 0.25, 0, doorWoodDarkMat);
  addBox(DOOR_PANEL_W, 0.16, 0.125, DOOR_PANEL_W / 2, DOOR_PANEL_H - 0.19, 0, doorWoodDarkMat);
  const braceLen = Math.hypot(DOOR_PANEL_W - 0.24, DOOR_PANEL_H - 0.46);
  addBox(braceLen, 0.12, 0.125, DOOR_PANEL_W / 2, DOOR_PANEL_H / 2 + 0.03, 0, doorWoodDarkMat,
    Math.atan2(DOOR_PANEL_H - 0.46, DOOR_PANEL_W - 0.24));
  // Three black iron strap hinges on the pivot edge.
  for (const y of [0.38, 1.09, 1.80]) {
    addBox(0.28, 0.09, 0.13, 0.14, y, 0, doorIronMat);
  }
  // Brass knob and backplate on both faces, near the free edge.
  for (const side of [-1, 1]) {
    addBox(0.11, 0.25, 0.03, DOOR_PANEL_W - 0.17, 1.05, side * (DOOR_PANEL_T / 2 + 0.012), doorBrassMat);
    const knob = new THREE.Mesh(doorKnobGeo, mat(doorBrassMat));
    knob.position.set(DOOR_PANEL_W - 0.17, 1.05, side * (DOOR_PANEL_T / 2 + 0.06));
    pivot.add(knob);
    meshes.push(knob);
  }
  return { root, pivot, meshes };
}

// ---- Ladder: a second deployable kind ------------------------------------
// Mounted upright on the vertical face of a building mesh. Local +Y is world
// up, local +Z points outward from the wall into the air, local X runs across
// the wall. The same record drives both the visible rails/rungs and the
// invisible movement zone along the ladder's length.
const LADDER_W = 0.72;
const LADDER_H = 3.05;       // pokes slightly above a 3 m wall top to ease dismount
const LADDER_STANDOFF = 0.006;
const LADDER_BOTTOM_GAP = 0.04;
const LADDER_CLIMB_JOIN_TOL = 0.03; // aim at least this far above a lower ladder's top to stack on it
const LADDER_VOL_MIN_Z = 0.012, LADDER_VOL_MAX_Z = 0.132;
const LADDER_ZONE_HALF_WIDTH = LADDER_W / 2 + PLAYER_RADIUS * 0.5; // 0.66 m each side of centre
const LADDER_ZONE_DEPTH = PLAYER_RADIUS + 0.18;                   // 0.78 m out from the wall surface
const LADDER_ZONE_BELOW = 0.10;                                   // include feet at floor/base level for boarding
const LADDER_MOVE_SPEED = 1.1;    // m/s slow molasses-speed movement in the zone
const LADDER_VISCOSITY = 14;      // 1/s response: heavy damping while climbing, not while launching
const LADDER_JUMP_SPEED = 7.5;   // m/s initial brief jolt: straight up with Space alone, else along the look-relative held direction
const LADDER_JUMP_TAIL = 1.35;   // diagnostic launch flag clears once the decaying jolt reaches normal slow-climb scale
const ladderRailMat = new THREE.MeshStandardMaterial({ color: 0x8c5a2f, roughness: 0.9 });
const ladderRungMat = new THREE.MeshStandardMaterial({ color: 0xc08f58, roughness: 0.88 });
capFog(ladderRailMat); capFog(ladderRungMat);

function buildLadderModel(ghost) {
  const root = new THREE.Group();
  root.name = ghost ? 'ladder-ghost' : 'ladder';
  const meshes = [];
  const mat = (m) => ghost ? buildGhostMat : m;
  const addBox = (w, h, d, x, y, z, m) => {
    const mesh = new THREE.Mesh(unitBox, mat(m));
    mesh.scale.set(w, h, d);
    mesh.position.set(x, y, z);
    root.add(mesh);
    meshes.push(mesh);
    return mesh;
  };
  const railW = 0.075;
  for (const side of [-1, 1]) {
    addBox(railW, LADDER_H, 0.08, side * (LADDER_W / 2 - railW / 2), LADDER_H / 2, 0.055, ladderRailMat);
  }
  const rungs = 10;
  for (let i = 0; i < rungs; i++) {
    const y = 0.26 + i * ((LADDER_H - 0.52) / (rungs - 1));
    addBox(LADDER_W - railW * 2 + 0.065, 0.06, 0.06, 0, y, 0.095, ladderRungMat);
  }
  // Two dark wall brackets/ties behind the rails, visible through the rungs.
  for (const y of [0.2, LADDER_H - 0.17]) addBox(0.55, 0.055, 0.04, 0, y, 0.022, doorIronMat);
  return { root, meshes };
}

function ensureDeployGhost(kind) {
  if (!DEPLOY.ghost || DEPLOY.ghostKind !== kind) {
    if (DEPLOY.ghost) scene.remove(DEPLOY.ghost);
    if (kind === 'door') {
      DEPLOY.ghost = buildDoorModel(true).root;
    } else if (kind === 'ladder') {
      DEPLOY.ghost = buildLadderModel(true).root;
    } else if (kind === 'furnace') {
      DEPLOY.ghost = buildFurnaceModel({ ghost: true, ghostMat: buildGhostMat }).root;
    } else {
      DEPLOY.ghost = new THREE.Group();
      DEPLOY.ghostKind = '';
      scene.add(DEPLOY.ghost);
      return DEPLOY.ghost;
    }
    DEPLOY.ghostKind = kind;
    scene.add(DEPLOY.ghost);
  }
  return DEPLOY.ghost;
}

// The item currently held in the selected hotbar slot, when it is a
// deployable and gameplay (not inventory/options/build mode) owns input.
function heldDeployableId() {
  if (!hasPointerControl() || invOpen || optionsOpen || BUILD.mode === 'build') return null;
  const it = inv[HOTBAR_START + selected];
  if (!it || it.count <= 0 || vmId !== it.id) return null;
  const def = ITEMS[it.id];
  return def && def.category === 'deployable' ? it.id : null;
}

const _deployRay = new THREE.Raycaster();
const _deployCenter = new THREE.Vector2(0, 0);

// Door frames only: intersect the view ray with each doorway wall's plane and
// accept it only when the hit lies on that doorway piece's rectangular face.
// The door then snaps exactly to the frame's midpoint, base and yaw.
function doorCandidateForRay(ray) {
  let best = null;
  for (const p of BUILD.pieces) {
    if (p.type !== 'wall_doorway' || !p.d) continue;
    const d = p.d, yaw = d.yaw;
    const cs = Math.cos(yaw), sn = Math.sin(yaw);
    const nx = sn, nz = cs; // wall's local +z normal in world space
    const denom = ray.direction.x * nx + ray.direction.z * nz;
    if (Math.abs(denom) < 1e-5) continue;
    const t = ((d.mid[0] - ray.origin.x) * nx + (d.mid[1] - ray.origin.z) * nz) / denom;
    if (t < 0.05 || t > DOOR_REACH) continue;
    const px = ray.origin.x + ray.direction.x * t;
    const py = ray.origin.y + ray.direction.y * t;
    const pz = ray.origin.z + ray.direction.z * t;
    const dx = px - d.mid[0], dz = pz - d.mid[1];
    const lx = dx * cs - dz * sn;
    const ly = py - d.base;
    if (Math.abs(lx) > BUILD_CELL / 2 + 0.03 || ly < -0.04 || ly > WALL_H + 0.04) continue;
    if (!best || t < best.t) best = { piece: p, t, lx, ly };
  }
  if (!best) return null;
  const p = best.piece, d = p.d;
  const occupied = DEPLOY.placed.some((q) => q.type === 'door' && q.hostId === p.id);
  return {
    type: 'door', hostId: p.id, valid: !occupied, reason: occupied ? 'occupied' : null,
    x: d.mid[0], z: d.mid[1], base: d.base, yaw: d.yaw,
    aim: { x: best.lx, y: best.ly, distance: best.t },
  };
}

// Oriented ladder footprint in XZ: local u runs across the wall, local d runs
// outward along the face normal. Returns a convex world-space quad.
function ladderFootprint(x, z, nx, nz, minD = LADDER_VOL_MIN_Z, maxD = LADDER_VOL_MAX_Z) {
  const tx = nz, tz = -nx, h = LADDER_W / 2;
  return [[-h, minD], [h, minD], [h, maxD], [-h, maxD]].map(([u, d]) =>
    [x + tx * u + nx * d, z + tz * u + nz * d]);
}
function colliderFootprint(c) {
  return [[-c.hx, -c.hz], [c.hx, -c.hz], [c.hx, c.hz], [-c.hx, c.hz]].map(([lx, lz]) =>
    [c.x + lx * c.cs + lz * c.sn, c.z - lx * c.sn + lz * c.cs]);
}

// True obstruction reason for a proposed upright ladder at root (x,y,z) with
// outward horizontal normal n. Tests its thin volume against terrain, every
// nearby solid collider, and already-placed ladders. Its own supporting wall
// lies behind the plane, outside the volume, so merely touching is allowed.
function ladderClippingReason(x, y, z, nx, nz) {
  const tx = nz, tz = -nx, top = y + LADDER_H;
  const rect = ladderFootprint(x, z, nx, nz);
  // Terrain poking into the rails/rungs at any depth across the ladder.
  for (const u of [-LADDER_W / 2, 0, LADDER_W / 2]) {
    for (const d of [0.02, 0.07, 0.125]) {
      const sx = x + tx * u + nx * d, sz = z + tz * u + nz * d;
      if (sampleTerrain(sx, sz) > y + 0.015) return 'blocked by terrain';
    }
  }
  for (const c of nearbyColliders(x, z)) {
    if (c.t === 4) {
      const cy0 = c.y0 !== undefined ? c.y0 : -Infinity, cy1 = c.y1 !== undefined ? c.y1 : Infinity;
      if (cy1 <= y + 0.01 || cy0 >= top - 0.01) continue;
      if (polysOverlap(rect, colliderFootprint(c))) return 'blocked';
    } else if (c.t === 5) {
      if (c.y0 !== undefined && (c.y1 <= y + 0.01 || c.y0 >= top - 0.01)) continue;
      if (polysOverlap(rect, c.poly)) return 'blocked';
    } else if (c.t === 2) {
      if (!c.alive || !c.poly) continue;
      if (polysOverlap(rect, c.poly)) return 'blocked';
    } else if (c.t === 3) {
      if (!c.levels) continue;
      for (const lv of c.levels) {
        if (lv.y < y - 0.25 || lv.y > top + 0.25) continue;
        if (polysOverlap(rect, lv.poly)) return 'blocked';
      }
    } else if (c.t === 0) {
      if (c.r <= 0 || (c.topY !== undefined && c.topY <= y + 0.01)) continue;
      const dx = c.x - x, dz = c.z - z;
      const u = dx * tx + dz * tz, d = dx * nx + dz * nz;
      const du = THREE.MathUtils.clamp(u, -LADDER_W / 2, LADDER_W / 2);
      const dd = THREE.MathUtils.clamp(d, LADDER_VOL_MIN_Z, LADDER_VOL_MAX_Z);
      if ((u - du) * (u - du) + (d - dd) * (d - dd) < c.r * c.r) return 'blocked';
    }
  }
  // No stacking a second ladder through an existing one.
  for (const rec of DEPLOY.placed) {
    if (rec.type !== 'ladder') continue;
    if (top <= rec.base + 0.01 || y >= rec.base + LADDER_H - 0.01) continue;
    if (polysOverlap(rect, ladderFootprint(rec.x, rec.z, rec.normal.x, rec.normal.z))) return 'occupied';
  }
  return null;
}

// A ray hit on an upright rectangular building mesh can host a ladder on its
// vertical face. The ladder follows the hit horizontally (clamped so the whole
// width stays on that face), anchors at the face bottom, and uses the same yaw
// as the hit surface's outward normal.
function ladderCandidateForRay(ray) {
  camera.updateMatrixWorld(true);
  const groups = BUILD.pieces.map((p) => p.group);
  if (!groups.length) return null;
  const hits = _deployRay.intersectObjects(groups, true);
  let hit = null, piece = null;
  for (const h of hits) {
    if (h.distance > 8.0 || !h.face || !h.object || !h.object.isMesh) continue;
    if (h.object.userData.buildDetail) continue; // decorative overlay: the structural face behind hosts ladders
    if (h.object.material === buildMatGlass) continue; // glass cannot host a ladder; look through it
    hit = h;
    piece = BUILD.pieces.find((p) => { let o = h.object; while (o && o !== p.group) o = o.parent; return !!o; });
    break;
  }
  if (!hit || !piece) return null;
  const mesh = hit.object;
  // Only upright boxes are usable faces (walls, rectangular foundations...).
  if (mesh.geometry !== unitBox || Math.abs(mesh.rotation.x) > 1e-5 || Math.abs(mesh.rotation.z) > 1e-5) return null;
  const ln = hit.face.normal;
  if (Math.abs(ln.y) > 0.12) return null; // walking surface/top, not a vertical face
  const normal = ln.clone().transformDirection(mesh.matrixWorld);
  if (Math.abs(normal.y) > 0.06) return null;
  normal.y = 0; normal.normalize();
  const nx = normal.x, nz = normal.z;
  const tangent = new THREE.Vector3(nz, 0, -nx);
  const halfW = Math.abs(ln.x) > 0.9 ? Math.abs(mesh.scale.z) * 0.5 : Math.abs(mesh.scale.x) * 0.5;
  const center = mesh.getWorldPosition(new THREE.Vector3());
  const faceBottom = center.y - Math.abs(mesh.scale.y) * 0.5;
  const faceTop = center.y + Math.abs(mesh.scale.y) * 0.5;
  const hitOffset = (hit.point.x - center.x) * tangent.x + (hit.point.z - center.z) * tangent.z;
  const maxOffset = Math.max(0, halfW - LADDER_W / 2);
  const offset = THREE.MathUtils.clamp(hitOffset, -maxOffset, maxOffset);
  // Move from hit point to snapped lateral position; include outward standoff.
  let x = hit.point.x + tangent.x * (offset - hitOffset) + nx * LADDER_STANDOFF;
  let z = hit.point.z + tangent.z * (offset - hitOffset) + nz * LADDER_STANDOFF;
  let base = faceBottom + LADDER_BOTTOM_GAP;
  // Stacking: when the aim is on a wall storey above a ladder already on this
  // same face, the new ladder continues from the top of the highest one below.
  // Aligning it laterally makes the pair one seamless climb (no overlap that
  // would wrongly read as "occupied"). Aiming alongside the existing ladder
  // within its width also snaps directly above it; aiming at the ladder's own
  // storey keeps the normal occupied check below.
  let stackTop = -Infinity;
  for (const rec of DEPLOY.placed) {
    if (rec.type !== 'ladder') continue;
    if (rec.normal.x * nx + rec.normal.z * nz < 0.9995) continue;
    const dx = rec.x - x, dz = rec.z - z;
    const planeDist = dx * nx + dz * nz;
    const lateral = dx * tangent.x + dz * tangent.z;
    if (Math.abs(planeDist) > 0.03 || Math.abs(lateral) > LADDER_W * 0.6) continue;
    const top = rec.base + LADDER_H;
    if (hit.point.y < top - LADDER_CLIMB_JOIN_TOL) continue; // aiming at/under this ladder, not above it
    if (top > stackTop) { stackTop = top; x = rec.x; z = rec.z; }
  }
  if (stackTop > base) base = stackTop;
  const yaw = Math.atan2(nx, nz);
  const widthOK = halfW * 2 >= LADDER_W - 1e-4;
  // Most of the ladder must be backed by the wall face; its top may poke a
  // little above the wall (up to 35 cm) so it can reach over a wall top.
  const heightOK = faceTop - faceBottom >= LADDER_H - 0.35 + LADDER_BOTTOM_GAP + 0.005;
  let valid = widthOK && heightOK;
  let reason = !widthOK ? 'face too narrow' : !heightOK ? 'face too short' : null;
  const clip = valid ? ladderClippingReason(x, base, z, nx, nz) : null;
  if (clip) { valid = false; reason = clip; }
  return {
    type: 'ladder', hostId: piece.id, hostMesh: mesh.uuid, valid, reason,
    x, z, base, yaw, width: LADDER_W, height: LADDER_H, normal: { x: nx, z: nz }, tangent: { x: tangent.x, z: tangent.z },
    surface: { halfWidth: halfW, bottom: faceBottom, top: faceTop, hitOffset, offset },
  };
}

// ---- Furnace placement: third-of-a-tile lattice on foundations/floors -----
// Only horizontal top surfaces of a foundation_* or floor_* piece are valid.
// Square tiles expose a 3 x 3 lattice (local offsets -1, 0, +1 m, pitch 1 m):
// nine furnaces fit in one 1x1 room cell. A triangular tile accepts the one
// position where the 1 m kiln fits: its centroid.
function furnaceCandidateForRay(ray) {
  camera.updateMatrixWorld(true);
  const supports = BUILD.pieces.filter((p) => p.d && p.d.poly && (IS_FOUND(p.type) || IS_FLOOR(p.type)));
  if (!supports.length) return null;
  _deployRay.set(ray.origin, ray.direction);
  // Cast against every building piece so aiming at a wall/stair cannot place
  // "through" it onto a slab hidden behind. Existing furnaces are deliberately
  // not blockers: the 3x3 lattice must stay placeable from one viewpoint even
  // when nearer kilns stand between the player and the back row.
  const hits = _deployRay.intersectObjects(BUILD.pieces.map((p) => p.group), true);
  for (const hit of hits) {
    if (hit.distance > FURNACE_REACH) break;
    if (!hit.object || !hit.object.isMesh) continue;
    let owner = hit.object, piece = null;
    while (owner) { piece = BUILD.pieces.find((p) => p.group === owner) || null; if (piece) break; owner = owner.parent; }
    if (!piece) continue;
    if (!supports.includes(piece)) return null; // first visible build surface is not a foundation/floor
    // Must be hit on the walkable top (small grout/trim relief is accepted),
    // never the side or underside of the slab.
    if (hit.point.y < piece.maxY - 0.035 || hit.point.y > piece.maxY + 0.16) continue;
    const d = piece.d;
    let x, z;
    if (piece.type === 'foundation_sq' || piece.type === 'floor_sq') {
      const cs = Math.cos(d.yaw), sn = Math.sin(d.yaw);
      const dx = hit.point.x - d.cx, dz = hit.point.z - d.cz;
      const lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
      const u = THREE.MathUtils.clamp(Math.round(lx / FURNACE_GRID), -1, 1) * FURNACE_GRID;
      const v = THREE.MathUtils.clamp(Math.round(lz / FURNACE_GRID), -1, 1) * FURNACE_GRID;
      x = d.cx + u * cs + v * sn;
      z = d.cz - u * sn + v * cs;
    } else {
      [x, z] = polyCentroid(d.poly);
    }
    if (!pointInPoly([x, z], d.poly)) continue;
    const occupied = DEPLOY.placed.some((q) => q.type === 'furnace' &&
      (q.x - x) * (q.x - x) + (q.z - z) * (q.z - z) < FURNACE_GRID * FURNACE_GRID - 1e-5);
    // Turn the firebox toward the player so the flames are visible on placing.
    const yaw = Math.atan2(pos.x - x, pos.z - z);
    return {
      type: 'furnace', valid: !occupied, reason: occupied ? 'occupied' : null,
      x, z, base: piece.maxY, top: piece.maxY, yaw, width: FURNACE_WIDTH, height: FURNACE_HEIGHT,
      hostId: piece.id, supportId: piece.id, supportType: piece.type, snappedLocal: piece.type === 'foundation_sq' || piece.type === 'floor_sq',
    };
  }
  return null;
}

function deployCandidateFor(kind, ray) {
  if (kind === 'door') return doorCandidateForRay(ray);
  if (kind === 'ladder') return ladderCandidateForRay(ray);
  if (kind === 'furnace') return furnaceCandidateForRay(ray);
  return null;
}

function addDoorCollider(door) {
  const c = door.collider;
  if (door.colliderActive) return;
  c.x = door.x; c.z = door.z; c.cs = Math.cos(door.yaw); c.sn = Math.sin(door.yaw);
  door.colliderActive = true;
  addCollider(c);
}

function removeDoorCollider(door) {
  if (!door.colliderActive) return;
  removeCollider(door.collider);
  door.colliderActive = false;
}

function toggleDoor(door) {
  if (door.open && door.openT === 1) {
    door.open = false; // start closing
    if (MP && !applyingRemote) MP.publishDoor(door);
    return;
  }
  if (!door.open && door.openT === 0) {
    door.open = true; // start opening; the leaf no longer blocks the way
    removeDoorCollider(door);
    if (MP && !applyingRemote) MP.publishDoor(door);
    return;
  }
  // Reversing part-way through a swing: head back from the current angle.
  door.open = !door.open;
  if (door.open) removeDoorCollider(door);
  if (MP && !applyingRemote) MP.publishDoor(door);
}

function updateDoor(door, dt) {
  const target = door.open ? 1 : 0;
  if (door.openT === target) return;
  const step = dt / DOOR_ANIM_TIME;
  door.openT = door.open ? Math.min(1, door.openT + step) : Math.max(0, door.openT - step);
  door.angle = -DOOR_OPEN_ANGLE * door.openT;
  door.pivot.rotation.y = door.angle;
  if (!door.open && door.openT === 0) addDoorCollider(door);
}

function placeDoor(cand) {
  const frame = BUILD.pieces.find((p) => p.id === cand.hostId && p.type === 'wall_doorway');
  if (!frame) return null;
  const model = buildDoorModel(false);
  model.root.position.set(cand.x, cand.base, cand.z);
  model.root.rotation.y = cand.yaw;
  deployGroup.add(model.root);
  const door = {
    id: DEPLOY.nextId++, type: 'door', hostId: frame.id,
    group: model.root, pivot: model.pivot, meshes: model.meshes,
    x: cand.x, z: cand.z, base: cand.base, yaw: cand.yaw,
    open: false, openT: 0, angle: 0, animDuration: DOOR_ANIM_TIME,
    colliderActive: false,
    collider: { t: 4, x: cand.x, z: cand.z, cs: Math.cos(cand.yaw), sn: Math.sin(cand.yaw),
      hx: DOOR_PANEL_W / 2, hz: DOOR_PANEL_T / 2, y0: cand.base + 0.03, y1: cand.base + DOOR_PANEL_H + 0.03, door: true },
  };
  model.root.userData.deploy = door;
  addDoorCollider(door);
  DEPLOY.placed.push(door);
  if (MP && !applyingRemote) MP.publishDeployAdd(door);
  return door;
}

function placeLadder(cand) {
  const host = BUILD.pieces.find((p) => p.id === cand.hostId);
  if (!host) return null;
  const model = buildLadderModel(false);
  model.root.position.set(cand.x, cand.base, cand.z);
  model.root.rotation.y = cand.yaw;
  deployGroup.add(model.root);
  const ladder = {
    id: DEPLOY.nextId++, type: 'ladder', hostId: host.id,
    group: model.root, meshes: model.meshes,
    x: cand.x, z: cand.z, base: cand.base, yaw: cand.yaw,
    normal: { x: cand.normal.x, z: cand.normal.z }, tangent: { x: cand.tangent.x, z: cand.tangent.z },
    height: LADDER_H, width: LADDER_W,
  };
  model.root.userData.deploy = ladder;
  DEPLOY.placed.push(ladder);
  if (MP && !applyingRemote) MP.publishDeployAdd(ladder);
  return ladder;
}

// Clay furnace collider: a solid of revolution matching the rendered pot's
// lathe silhouette (wide belly, narrowing shoulder/neck, rounded crown top).
// Absolute heights let the generic radial-profile helpers resolve against the
// player's feet/head band wherever the kiln sits (ground, foundation, floor).
function makeFurnaceCollider(x, z, base) {
  const last = FURNACE_BODY_PROFILE.length - 1;
  const radialProfile = FURNACE_BODY_PROFILE.map(([r, dy], i) =>
    ({ r, y: base + (i === last ? FURNACE_HEIGHT : dy) }));
  return {
    t: 0, x, z, r: FURNACE_COLLIDER_RADIUS, topY: base + FURNACE_HEIGHT,
    baseY: base, furnace: true, radialProfile,
  };
}

function placeFurnace(cand) {
  const host = BUILD.pieces.find((p) => p.id === cand.supportId && p.d && (IS_FOUND(p.type) || IS_FLOOR(p.type)));
  if (!host) return null;
  if (DEPLOY.placed.some((q) => q.type === 'furnace' &&
      (q.x - cand.x) ** 2 + (q.z - cand.z) ** 2 < FURNACE_GRID * FURNACE_GRID - 1e-5)) return null;
  const model = buildFurnaceModel({ scale: 1 });
  const root = model.root;
  root.position.set(cand.x, cand.base, cand.z);
  root.rotation.set(0, cand.yaw, 0);
  deployGroup.add(root);
  const rec = {
    id: DEPLOY.nextId++, type: 'furnace', hostId: host.id, supportId: host.id,
    group: root, model, meshes: model.meshes,
    x: cand.x, z: cand.z, base: cand.base, top: cand.base, yaw: cand.yaw,
    width: FURNACE_WIDTH, height: FURNACE_HEIGHT, supportType: host.type,
    on: false, // user power state; needs wood and turns itself off when empty
    fuel: { id: 'wood', count: 0 }, // one stack, 1000 max
    ore: [null, null],              // two independent stacks of any smeltable ore
    output: [null, null, null],     // three take-only stacks (products + charcoal)
    burnedWood: 0, burnTime: 0,
    charcoalProgress: 0,
    smeltProgress: { metal_ore: 0, sulfur_ore: 0, high_quality_metal_ore: 0 },
    produced: { metal: 0, high_quality_metal: 0, sulfur: 0, charcoal: 0 },
    blocked: false, stopReason: null, colliderActive: true,
    collider: makeFurnaceCollider(cand.x, cand.z, cand.base),
  };
  Object.defineProperties(rec, {
    wood: { enumerable: true, get() { return this.fuel.count; }, set(v) { this.fuel.count = Math.max(0, Math.min(FURNACE_WOOD_CAPACITY, Number(v) || 0)); } },
    burning: { enumerable: true, get() { return this.on && this.fuel.count > 0; } },
  });
  root.userData.deploy = rec; root.userData.furnace = rec;
  addCollider(rec.collider);
  DEPLOY.placed.push(rec);
  FURNACES.push(rec);
  updateFurnaceFire(model.parts, false, 0);
  if (MP && !applyingRemote) MP.publishDeployAdd(rec);
  return rec;
}

function removeDeployable(rec) {
  if (rec.type === 'door') removeDoorCollider(rec);
  if (rec.type === 'furnace') {
    if (rec.colliderActive) { removeCollider(rec.collider); rec.colliderActive = false; }
    const fi = FURNACES.indexOf(rec); if (fi >= 0) FURNACES.splice(fi, 1);
    updateFurnaceFire(rec.model.parts, false, 0);
    if (furnaceOpenRec === rec) closeFurnace();
  }
  deployGroup.remove(rec.group);
  const i = DEPLOY.placed.indexOf(rec);
  if (i >= 0) DEPLOY.placed.splice(i, 1);
  if (MP && !applyingRemote) MP.publishDeployRemove(rec);
}

// A building piece that is removed takes anything deployed on it with it.
function removeDeployablesOnHost(hostId) {
  for (const rec of DEPLOY.placed.slice()) if (rec.hostId === hostId) removeDeployable(rec);
}

// E interaction: the nearest door leaf under the crosshair within reach. An
// open leaf has swung out of the doorway, so also accept the closed-leaf
// footprint in the frame: looking at the doorway still operates its door.
function tryToggleDoor() {
  camera.updateMatrixWorld(true);
  _deployRay.setFromCamera(_deployCenter, camera);
  let best = null, bestDist = DOOR_REACH;
  for (const rec of DEPLOY.placed) {
    if (rec.type !== 'door') continue;
    let dist = Infinity;
    rec.group.updateMatrixWorld(true);
    const hits = _deployRay.intersectObject(rec.group, true);
    for (const h of hits) if (h.distance < dist) dist = h.distance;
    // Virtual closed leaf: ray/plane hit inside the panel rectangle.
    const ray = _deployRay.ray, cs = Math.cos(rec.yaw), sn = Math.sin(rec.yaw);
    const nx = sn, nz = cs;
    const denom = ray.direction.x * nx + ray.direction.z * nz;
    if (Math.abs(denom) > 1e-5) {
      const t = ((rec.x - ray.origin.x) * nx + (rec.z - ray.origin.z) * nz) / denom;
      if (t > 0.05 && t < dist) {
        const dx = ray.origin.x + ray.direction.x * t - rec.x;
        const dz = ray.origin.z + ray.direction.z * t - rec.z;
        const lx = dx * cs - dz * sn;
        const ly = ray.origin.y + ray.direction.y * t - rec.base;
        if (Math.abs(lx) <= DOOR_PANEL_W / 2 + 0.02 && ly >= 0 && ly <= DOOR_PANEL_H + 0.03) dist = t;
      }
    }
    if (dist <= bestDist) { bestDist = dist; best = rec; }
  }
  if (!best) return false;
  toggleDoor(best);
  return true;
}

// ---- Furnace GUI, inventory transfers, and hold-E radial ------------------
const furnaceEl = document.getElementById('furnace-ui');
const furnaceStateEl = document.getElementById('furnace-state');
const furnaceWoodReadout = document.getElementById('furnace-wood-readout');
const furnaceBurnReadout = document.getElementById('furnace-burn-readout');
const furnaceToggleBtn = document.getElementById('furnace-toggle');
const furnaceTakeBtn = document.getElementById('furnace-take');
const furnaceSlotEls = Array.from(document.querySelectorAll('.furnace-slot'));
const furnaceRadialEl = document.getElementById('furnace-radial');
const furnaceRadialSub = document.getElementById('furnace-radial-sub');
const furnaceRadialAction = document.getElementById('furnace-radial-fr-action');
const furnaceRadialPickup = document.getElementById('furnace-radial-fr-pickup');
const furnaceRadialActionLabel = document.getElementById('furnace-radial-action-label');

function inventoryFreeFor(id) {
  const max = ITEMS[id].stack || 1;
  let free = 0;
  for (const s of inv) { if (!s) free += max; else if (s.id === id) free += Math.max(0, max - s.count); }
  return free;
}

function paintFurnaceSlot(el, stack) {
  const icon = el.querySelector('.f-icon'), count = el.querySelector('.f-count');
  if (stack && stack.count > 0) {
    const def = ITEMS[stack.id];
    icon.style.backgroundImage = 'url("' + def.iconUrl + '")';
    count.textContent = 'x' + Math.floor(stack.count + 1e-9);
    el.dataset.item = stack.id;
    el.title = def.name + ' ×' + Math.floor(stack.count + 1e-9);
  } else {
    icon.style.backgroundImage = ''; count.textContent = ''; el.dataset.item = ''; el.title = '';
  }
}

function renderFurnaceUI() {
  const f = furnaceOpenRec;
  if (!furnaceOpen) return;
  if (!f) { closeFurnace(); return; }
  const burning = f.on && f.fuel.count > 0;
  furnaceStateEl.textContent = f.on ? (f.blocked ? 'STOKED' : 'ON') : 'OFF';
  furnaceStateEl.classList.toggle('on', !!f.on);
  const woodShown = Math.floor(f.fuel.count + 1e-9);
  furnaceWoodReadout.innerHTML = 'Wood <b>' + woodShown + '</b> / ' + FURNACE_WOOD_CAPACITY;
  const secs = furnaceSecondsOfFuel(f);
  const whole = Math.max(0, Math.floor(secs + 1e-6));
  const mm = Math.floor(whole / 60), ss = whole % 60;
  furnaceBurnReadout.textContent = f.blocked && f.on ? 'Output full — clear a stack'
    : (burning ? 'Burning · ' : '') + mm + 'm ' + String(ss).padStart(2, '0') + 's of fuel remaining';
  furnaceToggleBtn.textContent = f.on ? 'Turn Off' : 'Turn On';
  furnaceToggleBtn.disabled = !f.on && !(f.fuel.id === 'wood' && f.fuel.count > 0);
  furnaceToggleBtn.title = furnaceToggleBtn.disabled ? 'Add wood first' : '';
  furnaceTakeBtn.disabled = !f.output.some((s) => s && s.count > 0);
  for (const el of furnaceSlotEls) {
    const kind = el.dataset.furnaceSlot, i = Number(el.dataset.index);
    const stack = kind === 'fuel' ? f.fuel : kind === 'ore' ? f.ore[i] : f.output[i];
    paintFurnaceSlot(el, stack);
  }
}

function startFurnaceDrag(rec, kind, index, el) {
  const stack = kind === 'fuel' ? rec.fuel : kind === 'ore' ? rec.ore[index] : rec.output[index];
  if (!stack || stack.count <= 0) return;
  drag = { furnace: rec, kind, index };
  el.classList.add('drag-src');
  ghostEl.style.backgroundImage = 'url("' + ITEMS[stack.id].iconUrl + '")';
  ghostEl.style.display = 'block';
}

function withdrawFurnaceStack(src, invIndex) {
  const rec = src.furnace, kind = src.kind, index = src.index;
  if (!rec || rec.type !== 'furnace' || !Number.isInteger(invIndex) || invIndex < 0 || invIndex >= inv.length) return false;
  let stack;
  if (kind === 'fuel') stack = rec.fuel;
  else if (kind === 'ore') stack = rec.ore[index];
  else if (kind === 'output') stack = rec.output[index];
  if (!stack || stack.count <= 0) return false;
  const dst = inv[invIndex], max = ITEMS[stack.id].stack || 1;
  if (dst && dst.id !== stack.id) return false;
  const room = dst ? Math.max(0, max - dst.count) : max;
  // Fuel burns continuously, so its stack may have a partial unit left from
  // the fuel currently being consumed. Only whole wood units can move into
  // the player's normal (integer-count) inventory stacks; the partial burning
  // unit stays in the firebox until burnt or the player leaves it behind.
  const take = kind === 'fuel' ? Math.min(Math.floor(stack.count + 1e-9), room) : Math.min(stack.count, room);
  if (take <= 0) return false;
  if (dst) dst.count += take; else inv[invIndex] = { id: stack.id, count: take };
  stack.count -= take;
  if (kind === 'fuel') {
    // Taking the stack takes every whole unit; a leftover sub-unit of the
    // currently burning log cannot be placed in inventory, so finish that
    // partial unit instead of leaving an invisible fraction in the firebox.
    if (stack.count < 1 - 1e-9) stack.count = 0;
  }
  else if (stack.count <= 0) { if (kind === 'ore') rec.ore[index] = null; else rec.output[index] = null; }
  if (rec.fuel.count <= 0 && rec.on) { rec.fuel.count = 0; rec.on = false; }
  renderSlots(); renderFurnaceUI();
  if (MP && !applyingRemote) MP.publishFurnace(rec);
  return true;
}

function depositInventorySlotToFurnace(srcSlot, fEl) {
  const rec = furnaceOpenRec;
  const item = inv[srcSlot];
  if (!rec || !item || !furnaceOpen) return false;
  const kind = fEl.dataset.furnaceSlot, index = Number(fEl.dataset.index);
  if (!furnaceSlotAccepts(kind, item.id)) return false; // wrong fuel/ore or any deposit to output
  let dst, take;
  if (kind === 'fuel') {
    if (item.id !== 'wood') return false;
    take = Math.min(item.count, Math.floor(MAX_STACK - rec.fuel.count + 1e-9));
    if (take <= 0) return false;
    rec.fuel.count += take; rec.fuel.id = 'wood';
  } else if (kind === 'ore' && index >= 0 && index < rec.ore.length) {
    if (!isFurnaceOre(item.id)) return false;
    dst = rec.ore[index];
    if (dst && dst.id !== item.id) return false; // deposit into the other ore slot instead
    take = Math.min(item.count, dst ? MAX_STACK - dst.count : MAX_STACK);
    if (take <= 0) return false;
    if (!dst) { dst = rec.ore[index] = { id: item.id, count: 0 }; }
    dst.count += take;
  } else return false;
  item.count -= take; if (item.count <= 0) inv[srcSlot] = null;
  renderSlots(); renderFurnaceUI();
  if (MP && !applyingRemote) MP.publishFurnace(rec);
  return true;
}

function collectFurnaceOutputs(rec) {
  if (!rec || rec.type !== 'furnace') return 0;
  let total = 0;
  for (let i = 0; i < rec.output.length; i++) {
    const stack = rec.output[i];
    if (!stack || stack.count <= 0) continue;
    const take = Math.min(stack.count, inventoryFreeFor(stack.id));
    if (take <= 0) continue;
    const before = stack.count;
    addItem(stack.id, take); // count is guaranteed to fit, so only a whole stack move happens
    const moved = before - (stack.count - take);
    stack.count -= take; total += take;
    if (stack.count <= 0) rec.output[i] = null;
  }
  renderSlots(); if (furnaceOpen) renderFurnaceUI();
  if (total > 0 && MP && !applyingRemote) MP.publishFurnace(rec);
  return total;
}

for (const el of furnaceSlotEls) {
  el.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const f = furnaceOpenRec; if (!f || !furnaceOpen) return;
    const kind = el.dataset.furnaceSlot, index = Number(el.dataset.index);
    const stack = kind === 'fuel' ? f.fuel : kind === 'ore' ? f.ore[index] : f.output[index];
    if (stack && stack.count > 0) startFurnaceDrag(f, kind, index, el);
  });
}
furnaceToggleBtn.addEventListener('click', () => {
  const f = furnaceOpenRec; if (!f) return;
  furnaceToggle(f);
  renderFurnaceUI();
});
furnaceTakeBtn.addEventListener('click', () => { collectFurnaceOutputs(furnaceOpenRec); });

function furnaceUnderCrosshair(maxDist = 5.5) {
  camera.updateMatrixWorld(true);
  _deployRay.setFromCamera(_deployCenter, camera);
  let best = null, bestDist = maxDist;
  for (const rec of FURNACES) {
    rec.group.updateMatrixWorld(true);
    const hits = _deployRay.intersectObject(rec.group, true);
    for (const h of hits) if (h.distance < bestDist && h.object && h.object.isMesh) { bestDist = h.distance; best = rec; }
  }
  return best;
}

function openFurnace(rec) {
  if (!rec || rec.type !== 'furnace') return false;
  if (furnaceOpen || backpackOpen || optionsOpen || invOpen || BUILD.mode === 'build' || BUILD.radialOpen) return false;
  setSoftLock(false);
  furnaceOpen = true; furnaceOpenRec = rec;
  document.body.classList.add('furnace-open');
  furnaceEl.classList.add('open'); furnaceEl.setAttribute('aria-hidden', 'false');
  // Show the normal inventory grid next to the workbench for drag-and-drop.
  upperEl.classList.add('open'); titleEl.classList.add('open');
  for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space']) keys[k] = false;
  primaryHeld = false;
  if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  locked = false;
  syncOverlay(); renderFurnaceUI();
  return true;
}

function closeFurnace(relock = true) {
  if (!furnaceOpen) return;
  furnaceOpen = false; furnaceOpenRec = null;
  document.body.classList.remove('furnace-open');
  furnaceEl.classList.remove('open'); furnaceEl.setAttribute('aria-hidden', 'true');
  if (!invOpen) { upperEl.classList.remove('open'); titleEl.classList.remove('open'); }
  if (drag) { endDragVisuals(); drag = null; }
  if (relock) requestLock();
  syncOverlay();
}

function tryOpenFurnace() {
  const rec = furnaceUnderCrosshair();
  if (!rec) return false;
  return openFurnace(rec);
}

// ---- Furnace pickup, both from the radial and as an ordinary dropped item --
function spawnDroppedStack(id, count, x, z, baseY, yaw) {
  const mesh = buildItemMesh(id);
  const lift = itemRestLift(mesh);
  mesh.position.set(x, baseY + lift, z);
  mesh.rotation.order = 'YXZ';
  if (mesh.userData && mesh.userData.restUpright) mesh.rotation.set(0, yaw === undefined ? Math.random() * Math.PI * 2 : yaw, 0);
  else mesh.rotation.set(Math.PI / 2, Math.random() * Math.PI * 2, 0);
  scene.add(mesh);
  const rec = { id, count, mesh, vel: new THREE.Vector3(), sleeping: true };
  dropped.push(rec);
  if (MP && !applyingRemote) MP.publishDropAdd(rec);
  return rec;
}

function restoreFurnaceContents(items, x, z, baseY) {
  let dropN = 0;
  for (const [id, amount] of items) {
    if (!(amount > 0)) continue;
    let left = amount;
    const room = Math.min(left, inventoryFreeFor(id));
    if (room > 0) { addItem(id, room); left -= room; }
    while (left > 0) {
      const chunk = Math.min(left, ITEMS[id].stack || MAX_STACK);
      const a = dropN * 2.399963 + 0.7, rr = dropN === 0 ? 0 : 0.36 + (dropN % 3) * 0.11;
      spawnDroppedStack(id, chunk, x + Math.cos(a) * rr, z + Math.sin(a) * rr, baseY);
      left -= chunk; dropN++;
    }
  }
  renderSlots();
}

// Pick up from the hold-E radial. With room the furnace stack goes straight
// into the player's inventory; with no room the furnace itself becomes an
// upright dropped world item at its old position and is picked up with E just
// like every other dropped stack. Stored resources are never silently lost:
// each whole stack is returned to free inventory space, with any overflow
// dropped alongside as its own normal world stack.
function pickUpFurnace(rec) {
  if (!rec || rec.type !== 'furnace' || !DEPLOY.placed.includes(rec)) return { ok: false, reason: 'missing' };
  const x = rec.x, z = rec.z, baseY = rec.base, yaw = rec.yaw;
  const contents = [];
  const woodWhole = Math.floor(rec.fuel.count + 1e-6);
  if (woodWhole > 0) contents.push(['wood', woodWhole]);
  for (const s of rec.ore) if (s && s.count > 0) contents.push([s.id, s.count]);
  for (const s of rec.output) if (s && s.count > 0) contents.push([s.id, s.count]);
  if (furnaceOpenRec === rec) closeFurnace();
  if (inventoryFreeFor('furnace') >= 1) {
    addItem('furnace', 1);
    removeDeployable(rec);
    restoreFurnaceContents(contents, x, z, baseY);
    return { ok: true, pickedUp: true, dropped: false };
  }
  removeDeployable(rec);
  restoreFurnaceContents(contents, x, z, baseY);
  // Spawn the furnace itself last so it is the most recent dropped item at the
  // player's crosshair; any overflowing stacks lie beside it.
  const drop = spawnDroppedStack('furnace', 1, x, z, baseY, yaw);
  return { ok: true, pickedUp: false, dropped: true, drop };
}

// ---- Hold-E radial: two choices (dynamic power action + pick up) ----------
const FURNACE_HOLD_TIME = 0.32; // seconds before a held E turns into the radial

function updateFurnaceRadialUI() {
  const f = furnaceRadialRec;
  if (!f) return;
  const can = !!f.on || (f.fuel.id === 'wood' && f.fuel.count > 0);
  const label = f.on ? 'Turn Off' : can ? 'Turn On' : 'Needs Wood';
  furnaceRadialActionLabel.textContent = label;
  furnaceRadialAction.setAttribute('aria-label', label);
  furnaceRadialAction.classList.toggle('disabled', !can);
  furnaceRadialAction.setAttribute('aria-disabled', can ? 'false' : 'true');
  furnaceRadialSub.textContent = (f.on ? 'ON' : 'OFF') + ' · ' + Math.floor(f.fuel.count + 1e-9) + ' wood';
}

function updateFurnaceRadialHighlight() {
  if (!furnaceRadialOpen) return;
  const dx = mouse.x - window.innerWidth / 2, dy = mouse.y - window.innerHeight / 2;
  const hi = Math.hypot(dx, dy) > 66 ? (dy < 0 ? 0 : 1) : -1;
  furnaceRadialHi = hi;
  furnaceRadialAction.classList.toggle('hi', hi === 0);
  furnaceRadialPickup.classList.toggle('hi', hi === 1);
}

function openFurnaceRadial(rec) {
  if (!rec || rec.type !== 'furnace' || !DEPLOY.placed.includes(rec) || furnaceRadialOpen) return false;
  setSoftLock(false);
  furnaceRadialRec = rec; furnaceRadialOpen = true; furnaceRadialHi = -1;
  mouse.x = window.innerWidth / 2; mouse.y = window.innerHeight / 2;
  furnaceRadialEl.classList.add('open'); furnaceRadialEl.setAttribute('aria-hidden', 'false');
  updateFurnaceRadialUI(); updateFurnaceRadialHighlight();
  for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space']) keys[k] = false;
  if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  locked = false; syncOverlay();
  return true;
}

function closeFurnaceRadial(relock = true) {
  if (!furnaceRadialOpen) return;
  furnaceRadialOpen = false; furnaceRadialRec = null; furnaceRadialHi = -1;
  furnaceRadialEl.classList.remove('open'); furnaceRadialEl.setAttribute('aria-hidden', 'true');
  furnaceRadialAction.classList.remove('hi'); furnaceRadialPickup.classList.remove('hi');
  if (relock) { requestLock(); syncOverlay(); }
}

function applyFurnaceRadialAction(rec, index) {
  if (!rec || rec.type !== 'furnace' || !DEPLOY.placed.includes(rec)) return false;
  if (index === 0) return !!furnaceToggle(rec);
  if (index === 1) { pickUpFurnace(rec); return true; }
  return false;
}

function updateFurnaceHold(dt) {
  if (!furnaceHold) return;
  if (!furnaceHold.down) { furnaceHold = null; return; }
  if (!DEPLOY.placed.includes(furnaceHold.rec)) { if (furnaceRadialOpen) closeFurnaceRadial(false); furnaceHold = null; return; }
  if (!furnaceHold.active && !furnaceRadialOpen) {
    furnaceHold.t += dt;
    if (furnaceHold.t >= FURNACE_HOLD_TIME) {
      furnaceHold.active = true;
      openFurnaceRadial(furnaceHold.rec);
    }
  }
  if (furnaceRadialOpen) {
    updateFurnaceRadialHighlight();
    updateFurnaceRadialUI();
  }
}

document.addEventListener('keyup', (e) => {
  if (e.code !== 'KeyE' || !furnaceHold) return;
  const h = furnaceHold;
  if (h.active && furnaceRadialOpen) {
    updateFurnaceRadialHighlight();
    const hi = furnaceRadialHi, rec = furnaceRadialRec || h.rec;
    furnaceHold = null;
    closeFurnaceRadial();
    if (hi >= 0) applyFurnaceRadialAction(rec, hi);
  } else {
    furnaceHold = null;
    openFurnace(h.rec);
  }
});
for (const [el, idx] of [[furnaceRadialAction, 0], [furnaceRadialPickup, 1]]) {
  el.addEventListener('click', (e) => {
    if (!furnaceRadialOpen) return;
    e.preventDefault(); e.stopPropagation();
    const rec = furnaceRadialRec;
    furnaceHold = null;
    closeFurnaceRadial();
    applyFurnaceRadialAction(rec, idx);
  });
}
window.addEventListener('blur', () => {
  if (furnaceRadialOpen) closeFurnaceRadial(false);
  furnaceHold = null;
});

// ---------------- Death: detached ragdoll limbs + lootable backpacks --------
// A dead explorer never keeps standing in the world. On the lethal frame each
// rendered limb (head, both arms, both legs, upper torso and pelvis) becomes
// an independent rigid-looking physics piece at its exact current pose. Pieces
// tumble/bounce under gravity, settle, and are removed ten seconds after death.
const CORPSE_DURATION = 10; // seconds every detached limb remains visible
const CORPSE_GRAVITY = 25;
const CORPSE_BOUNCE = 0.28;
const CORPSE_TOPPLE = 20; // gravity makes an upright long limb unstable and tip over
const corpseLimbs = [];
const CORPSE_STATS = { events: 0, spawned: 0, removed: 0, lastOwner: null, lastParts: [] };
const _corpseSpin = new THREE.Quaternion();
const _corpseAxis = new THREE.Vector3();
const _corpseMatrix = new THREE.Matrix4();
const _corpseThin = new THREE.Vector3();
const _corpseTargetDir = new THREE.Vector3();
const _corpseCorrection = new THREE.Quaternion();
const _corpseTargetQ = new THREE.Quaternion();

function makeCorpsePiece(avatar, source, ownerId, label, removeNames) {
  if (!source) return null;
  avatar.root.updateMatrixWorld(true);
  const clone = source.clone(true);
  if (removeNames) for (const name of removeNames) {
    const nested = clone.getObjectByName(name);
    if (nested) nested.removeFromParent();
  }
  // Exclude hidden held-tool/bow groups from the clone's measured volume;
  // they are not visible limbs and must not act as invisible long stilts.
  const hiddenNested = [];
  clone.traverse((o) => { if (o !== clone && !o.visible) hiddenNested.push(o); });
  for (const o of hiddenNested) o.removeFromParent();
  // Own the materials so a victim disconnecting (avatar.dispose) cannot
  // invalidate the detached limbs still tumbling on other players' screens.
  clone.traverse((o) => { if (o.isMesh && o.material && o.material.clone) o.material = o.material.clone(); });
  // Measure this rigid piece in its own local frame (the limb's joint frame).
  clone.position.set(0, 0, 0); clone.quaternion.identity(); clone.scale.set(1, 1, 1);
  clone.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(clone);
  if (box.isEmpty()) return null;
  const centerLocal = box.getCenter(new THREE.Vector3());
  const size = box.getSize(new THREE.Vector3());
  const half = [Math.max(0.03, size.x / 2), Math.max(0.03, size.y / 2), Math.max(0.03, size.z / 2)];
  const worldPos = new THREE.Vector3(), worldQuat = new THREE.Quaternion(), worldScale = new THREE.Vector3();
  source.matrixWorld.decompose(worldPos, worldQuat, worldScale);
  const centerWorld = centerLocal.clone().multiply(worldScale).applyQuaternion(worldQuat).add(worldPos);
  clone.position.copy(centerLocal).negate(); // holder origin is the piece's centre of mass
  const holder = new THREE.Group();
  holder.name = 'corpse-part-' + ownerId + '-' + label;
  holder.position.copy(centerWorld);
  holder.quaternion.copy(worldQuat);
  holder.scale.copy(worldScale);
  holder.add(clone);
  holder.userData.corpse = { ownerId, part: label };
  scene.add(holder);
  // A small outward kick away from the old joint makes the limbs visibly come
  // apart; gravity and tumbling do the rest of the physics.
  const outward = label === 'arm-left' ? -1.55 : label === 'arm-right' ? 1.55 :
    label === 'leg-left' ? -0.8 : label === 'leg-right' ? 0.8 : label === 'head' ? 0.1 : 0.25;
  const sideways = new THREE.Vector3(outward, 0, (Math.random() - 0.5) * 0.8).applyAxisAngle(new THREE.Vector3(0, 1, 0), avatar.root.rotation.y);
  const vel = new THREE.Vector3(sideways.x + (Math.random() - 0.5) * 0.35, 1.8 + Math.random() * 1.3, sideways.z);
  const angVel = new THREE.Vector3((Math.random() - 0.5) * 5.2, (Math.random() - 0.5) * 4.2, (Math.random() - 0.5) * 5.2);
  // Long upright limbs get a definite sideways tipping spin in addition to
  // the random tumble, so a near-vertical leg can never balance on its end.
  if (half[1] > half[0] * 1.12 && half[1] > half[2] * 1.12) {
    const side = label === 'arm-left' || label === 'leg-left' ? -1 : 1;
    angVel.x += side * 1.7;
    angVel.z += (label === 'head' ? -1.3 : 1.9);
  } else {
    // Torso/pelvis are wider than tall; spin them off their original upright
    // axis as well so every piece visibly drops rather than staying balanced.
    angVel.x += 0.9;
    angVel.z += 2.2;
  }
  const rec = {
    ownerId, part: label, holder, vel, angVel, half, thinAxis: half[0] <= half[1] && half[0] <= half[2] ? 0 : (half[1] <= half[2] ? 1 : 2),
    age: 0, ttl: CORPSE_DURATION,
    sleeping: false, inScene: true,
  };
  corpseLimbs.push(rec);
  CORPSE_STATS.spawned++;
  CORPSE_STATS.lastOwner = ownerId;
  CORPSE_STATS.lastParts.push(label);
  return rec;
}

function spawnCorpseFromAvatar(avatar, ownerId, ownerName) {
  if (!avatar || !avatar.root) return [];
  const before = CORPSE_STATS.spawned;
  const first = corpseLimbs.length;
  avatar.root.updateMatrixWorld(true);
  // The upper-body clone keeps its torso, clothing and the little worn pack;
  // its head and both arms are removed because those are separate pieces.
  const torsoSource = avatar.upper;
  const pieces = [
    ['head', avatar.head, null],
    ['arm-left', avatar.armL, null],
    ['arm-right', avatar.armR, null],
    ['leg-left', avatar.legL, null],
    ['leg-right', avatar.legR, null],
    ['torso', torsoSource, ['head', 'arm-left', 'arm-right']],
  ];
  for (const [label, source, remove] of pieces) makeCorpsePiece(avatar, source, ownerId, label, remove);
  // Hips, belt and buckle are direct meshes on the visual root; bundle them
  // into one rigid pelvis piece so no lonely buckle is left standing.
  const pelvis = new THREE.Group();
  for (const c of avatar.visual.children) if (c.isMesh) pelvis.add(c.clone(true));
  pelvis.matrix.copy(avatar.visual.matrixWorld);
  pelvis.matrix.decompose(pelvis.position, pelvis.quaternion, pelvis.scale);
  pelvis.updateMatrixWorld(true);
  if (pelvis.children.length) makeCorpsePiece(avatar, pelvis, ownerId, 'pelvis', null);
  CORPSE_STATS.events++;
  CORPSE_STATS.lastParts = corpseLimbs.slice(first).map((r) => r.part);
  return corpseLimbs.slice(first);
}

function spawnOwnCorpse() {
  try {
    const a = new BlockyPlayer({
      id: (MP && MP.id) || 'local', name: (MP && MP.name) || 'Wanderer',
      color: (MP && MP.color) || '#4f8fc0', seed: 7,
    });
    a.root.visible = true;
    a.update(0, { x: pos.x, y: pos.y, z: pos.z, yaw, headYaw, pitch, moving: false, sprinting: false, onGround: true, speed: 0, tool: vmId || '', bow: null });
    a.root.updateMatrixWorld(true);
    return spawnCorpseFromAvatar(a, (MP && MP.id) || 'local', (MP && MP.name) || 'Wanderer');
  } catch (e) { return []; }
}

function clearCorpses() {
  while (corpseLimbs.length) {
    const r = corpseLimbs.pop();
    if (r.holder && r.holder.parent) r.holder.parent.remove(r.holder);
  }
}

function updateCorpses(dt) {
  for (let i = corpseLimbs.length - 1; i >= 0; i--) {
    const r = corpseLimbs[i];
    r.age += dt;
    if (r.age >= r.ttl) {
      if (r.holder.parent) r.holder.parent.remove(r.holder);
      r.inScene = false; r.sleeping = true; r.removed = true;
      corpseLimbs.splice(i, 1);
      CORPSE_STATS.removed++;
      continue;
    }
    if (r.sleeping) continue;
    r.vel.y -= CORPSE_GRAVITY * dt;
    r.holder.position.addScaledVector(r.vel, dt);
    // A rigid rod balanced on its end is unstable under gravity. Torque =
    // (local long axis) x gravity grows the existing tilt so arms/legs do not
    // settle standing upright at their old joint height.
    const longY = r.half[1] > r.half[0] * 1.12 && r.half[1] > r.half[2] * 1.12;
    if (longY && r.age < 2.0) {
      _corpseAxis.set(0, 1, 0).applyQuaternion(r.holder.quaternion);
      r.angVel.x += _corpseAxis.z * CORPSE_TOPPLE * dt;
      r.angVel.z -= _corpseAxis.x * CORPSE_TOPPLE * dt;
      if (r.angVel.lengthSq() > 100) r.angVel.setLength(10);
    }
    const spin = r.angVel.length();
    if (spin > 1e-6) {
      _corpseAxis.copy(r.angVel).multiplyScalar(1 / spin);
      _corpseSpin.setFromAxisAngle(_corpseAxis, spin * dt);
      r.holder.quaternion.premultiply(_corpseSpin).normalize();
    }
    const p = r.holder.position;
    // Vertical support extent of the oriented box: project its three local
    // half-extents onto world up. This makes a long limb bounce on its actual
    // tip/side and lie flat at rest instead of hovering by a bounding sphere.
    _corpseMatrix.makeRotationFromQuaternion(r.holder.quaternion);
    const m = _corpseMatrix.elements;
    const hs = r.holder.scale;
    const extentY = Math.abs(m[1]) * r.half[0] * hs.x + Math.abs(m[5]) * r.half[1] * hs.y + Math.abs(m[9]) * r.half[2] * hs.z;
    const ground = groundAt(p.x, p.z);
    if (r.vel.y <= 0 && p.y - extentY <= ground) {
      p.y = ground + extentY;
      // After two seconds of free tumbling, settle onto the piece's thinnest
      // face. The shortest-arc correction turns the thin local axis upright,
      // so no body part can balance on a corner or stand where it died.
      if (r.age >= 2.0) {
        r.vel.set(0, 0, 0); r.angVel.set(0, 0, 0);
        if (r.thinAxis === 0) _corpseThin.set(1, 0, 0); else if (r.thinAxis === 1) _corpseThin.set(0, 1, 0); else _corpseThin.set(0, 0, 1);
        _corpseThin.applyQuaternion(r.holder.quaternion).normalize();
        _corpseTargetDir.set(0, _corpseThin.y >= 0 ? 1 : -1, 0);
        _corpseCorrection.setFromUnitVectors(_corpseThin, _corpseTargetDir);
        _corpseTargetQ.copy(_corpseCorrection).multiply(r.holder.quaternion);
        const blend = Math.min(1, dt * 9);
        r.holder.quaternion.slerp(_corpseTargetQ, blend).normalize();
        _corpseMatrix.makeRotationFromQuaternion(r.holder.quaternion);
        const mm = _corpseMatrix.elements;
        const ex = Math.abs(mm[1]) * r.half[0] * hs.x + Math.abs(mm[5]) * r.half[1] * hs.y + Math.abs(mm[9]) * r.half[2] * hs.z;
        p.y = ground + ex;
        if (r.holder.quaternion.angleTo(_corpseTargetQ) < 0.025 || r.age > 3.3) {
          r.holder.quaternion.copy(_corpseTargetQ).normalize();
          _corpseMatrix.makeRotationFromQuaternion(r.holder.quaternion);
          const fm = _corpseMatrix.elements;
          p.y = ground + Math.abs(fm[1]) * r.half[0] * hs.x + Math.abs(fm[5]) * r.half[1] * hs.y + Math.abs(fm[9]) * r.half[2] * hs.z;
          r.sleeping = true;
        }
        continue;
      }
      if (r.vel.y < 0) r.vel.y = -r.vel.y * CORPSE_BOUNCE;
      r.vel.x *= 0.62; r.vel.z *= 0.62; r.angVel.multiplyScalar(0.58);
    }
    // Keep detached pieces from sliding forever across the island boundary.
    const lim = WORLD_SIZE / 2 - 2;
    if (Math.abs(p.x) > lim || Math.abs(p.z) > lim) {
      p.x = THREE.MathUtils.clamp(p.x, -lim, lim); p.z = THREE.MathUtils.clamp(p.z, -lim, lim);
      r.vel.x = 0; r.vel.z = 0;
    }
  }
}

// ---- Lootable death backpack ------------------------------------------------
// All 30 inventory slots are copied into a room-owned storage record on the
// death frame. The server keeps it for one hour and removes it immediately
// once the last stack is looted. Every client renders the same canvas bag.
const BACKPACK_SLOTS = 30;
const BACKPACK_LIFETIME_MS = 60 * 60 * 1000;
const BACKPACK_REACH = 3.4;
const backpacks = []; // { uid, ownerId, ownerName, x, y, z, yaw, items, createdAt, expiresAt, model }
const backpackEl = document.getElementById('backpack-ui');
const backpackGridEl = document.getElementById('backpack-grid');
const backpackOwnerEl = document.getElementById('backpack-owner');
const backpackTakeAllBtn = document.getElementById('backpack-take-all');
const backpackSlotEls = [];
let targetBackpack = null;
const _bpCanvas = new THREE.MeshStandardMaterial({ color: 0x735234, roughness: 0.94, metalness: 0.02 });
const _bpCanvasDark = new THREE.MeshStandardMaterial({ color: 0x4d3724, roughness: 0.96, metalness: 0.01 });
const _bpLeather = new THREE.MeshStandardMaterial({ color: 0x2f261c, roughness: 0.82, metalness: 0.03 });
const _bpBrass = new THREE.MeshStandardMaterial({ color: 0xc29a58, roughness: 0.38, metalness: 0.72 });
for (const m of [_bpCanvas, _bpCanvasDark, _bpLeather, _bpBrass]) capFog(m);
const _bpBodyGeo = new THREE.SphereGeometry(0.34, 16, 10);
const _bpFlapGeo = new THREE.BoxGeometry(0.55, 0.105, 0.44);
const _bpPocketGeo = new THREE.BoxGeometry(0.34, 0.21, 0.11);
const _bpStrapGeo = new THREE.BoxGeometry(0.065, 0.48, 0.032);
const _bpRollGeo = new THREE.CylinderGeometry(0.105, 0.105, 0.57, 12);
const _bpHandleGeo = new THREE.TorusGeometry(0.115, 0.027, 8, 16);
const _bpBuckleGeo = new THREE.BoxGeometry(0.075, 0.06, 0.035);

function makeBackpackMesh() {
  const g = new THREE.Group();
  g.name = 'death-backpack';
  const add = (geo, mat, x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) => {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, y, z); mesh.scale.set(sx, sy, sz); mesh.rotation.set(rx, ry, rz);
    g.add(mesh); return mesh;
  };
  add(_bpBodyGeo, _bpCanvas, 0, 0.285, 0, 1.05, 0.86, 0.72); // main sack, bottom on ground
  add(_bpRollGeo, _bpCanvasDark, 0, 0.555, 0.02, 1, 1, 1, 0, 0, Math.PI / 2); // top bedroll
  add(_bpFlapGeo, _bpCanvasDark, 0, 0.44, 0.145, 1, 1, 1, -0.16, 0, 0);
  add(_bpPocketGeo, _bpCanvasDark, 0, 0.245, 0.235);
  add(_bpStrapGeo, _bpLeather, -0.145, 0.315, 0.263, 1, 1, 1, -0.04, 0, 0.04);
  add(_bpStrapGeo, _bpLeather, 0.145, 0.315, 0.263, 1, 1, 1, -0.04, 0, -0.04);
  add(_bpBuckleGeo, _bpBrass, -0.145, 0.405, 0.31);
  add(_bpBuckleGeo, _bpBrass, 0.145, 0.405, 0.31);
  add(_bpHandleGeo, _bpLeather, 0, 0.67, -0.02, 1, 1, 1, Math.PI / 2, 0, 0);
  g.userData.isDeathBackpack = true;
  return g;
}

function normalizeBackpackItems(raw) {
  const out = new Array(BACKPACK_SLOTS).fill(null);
  if (!Array.isArray(raw)) return out;
  for (let i = 0; i < Math.min(raw.length, BACKPACK_SLOTS); i++) {
    const s = raw[i];
    if (!s || typeof s.id !== 'string' || !ITEMS[s.id]) continue;
    const count = Math.floor(Number(s.count) || 0);
    if (count > 0) out[i] = { id: s.id, count: Math.min(ITEMS[s.id].stack || 1, count) };
  }
  return out;
}

function backpackStackCount(rec) { return rec && Array.isArray(rec.items) ? rec.items.filter(Boolean).length : 0; }

function upsertBackpack(raw) {
  if (!raw || !raw.uid) return null;
  let rec = backpacks.find((b) => b.uid === raw.uid);
  const items = normalizeBackpackItems(raw.items);
  if (!rec) {
    rec = {
      uid: String(raw.uid), ownerId: String(raw.owner || raw.ownerId || ''), ownerName: String(raw.ownerName || 'Wanderer'),
      x: Number(raw.x) || 0, y: Number(raw.y) || 0, z: Number(raw.z) || 0, yaw: Number(raw.yaw) || 0,
      items, createdAt: Number(raw.createdAt) || Date.now(), expiresAt: Number(raw.expiresAt) || (Date.now() + BACKPACK_LIFETIME_MS),
    };
    rec.model = makeBackpackMesh();
    rec.model.userData.backpack = rec;
    rec.model.position.set(rec.x, Math.max(rec.y, groundAt(rec.x, rec.z)), rec.z);
    rec.model.rotation.y = rec.yaw;
    scene.add(rec.model);
    backpacks.push(rec);
  } else {
    rec.ownerName = String(raw.ownerName || rec.ownerName); rec.items = items;
    rec.x = Number(raw.x) || rec.x; rec.y = Number(raw.y) || rec.y; rec.z = Number(raw.z) || rec.z;
    rec.yaw = Number(raw.yaw) || rec.yaw;
    rec.expiresAt = Number(raw.expiresAt) || rec.expiresAt;
    rec.model.position.set(rec.x, Math.max(rec.y, groundAt(rec.x, rec.z)), rec.z);
    rec.model.rotation.y = rec.yaw;
  }
  if (backpackOpenRec === rec) renderBackpackUI();
  return rec;
}

function removeBackpack(uid) {
  const i = backpacks.findIndex((b) => b.uid === uid);
  if (i < 0) return false;
  const rec = backpacks[i];
  if (backpackOpenRec === rec) closeBackpack(true);
  if (rec.model && rec.model.parent) rec.model.parent.remove(rec.model);
  if (targetBackpack === rec) targetBackpack = null;
  backpacks.splice(i, 1);
  return true;
}

function clearBackpacks() {
  if (backpackOpen) closeBackpack(false);
  for (const rec of backpacks) if (rec.model && rec.model.parent) rec.model.parent.remove(rec.model);
  backpacks.length = 0; targetBackpack = null;
}

function buildBackpackSlots() {
  if (!backpackGridEl) return;
  for (let i = 0; i < BACKPACK_SLOTS; i++) {
    const el = document.createElement('div');
    el.className = 'backpack-slot'; el.dataset.backpackSlot = String(i);
    el.setAttribute('aria-label', 'Backpack slot ' + (i + 1));
    const count = document.createElement('span'); count.className = 'bp-count'; el.appendChild(count);
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || !backpackOpen || !backpackOpenRec) return;
      e.preventDefault();
      const stack = backpackOpenRec.items[i];
      if (!stack || stack.count <= 0) return;
      drag = { backpack: backpackOpenRec, slot: i };
      el.classList.add('drag-src');
      ghostEl.style.backgroundImage = 'url("' + ITEMS[stack.id].iconUrl + '")';
      ghostEl.style.display = 'block';
    });
    backpackGridEl.appendChild(el); backpackSlotEls.push(el);
  }
}
buildBackpackSlots();

function renderBackpackUI() {
  if (!backpackOpen || !backpackOpenRec) return;
  const rec = backpackOpenRec;
  if (!backpacks.includes(rec)) { closeBackpack(false); return; }
  const stacks = backpackStackCount(rec);
  if (backpackOwnerEl) backpackOwnerEl.textContent = (rec.ownerName || 'Wanderer') + ' · ' + stacks + ' stack' + (stacks === 1 ? '' : 's');
  if (backpackTakeAllBtn) backpackTakeAllBtn.disabled = stacks === 0;
  for (let i = 0; i < backpackSlotEls.length; i++) {
    const el = backpackSlotEls[i], item = rec.items[i];
    el.style.backgroundImage = item ? 'url("' + ITEMS[item.id].iconUrl + '")' : '';
    const cnt = el.querySelector('.bp-count'); if (cnt) cnt.textContent = item && item.count > 1 ? 'x' + item.count : '';
    el.title = item ? ITEMS[item.id].name + ' ×' + item.count : '';
  }
  if (backpackOpenRec === rec) renderSlots();
}

function publishBackpackItems(rec) {
  if (!rec) return;
  if (MP && MP.online) MP.publishBackpackSet(rec.uid, rec.items);
  else if (!rec.items.some(Boolean)) removeBackpack(rec.uid);
}

function backpackUnderCrosshair(maxDist = BACKPACK_REACH) {
  if (!backpacks.length) return null;
  camera.updateMatrixWorld(true);
  _deployRay.setFromCamera(_deployCenter, camera);
  let best = null, bestDist = maxDist;
  for (const rec of backpacks) {
    rec.model.updateMatrixWorld(true);
    const hits = _deployRay.intersectObject(rec.model, true);
    for (const h of hits) if (h.distance < bestDist) { bestDist = h.distance; best = rec; }
  }
  return best;
}

function openBackpack(rec) {
  if (!rec || !backpacks.includes(rec) || backpackOpen) return false;
  if (playerDead || furnaceOpen || optionsOpen || invOpen || BUILD.mode === 'build' || BUILD.radialOpen) return false;
  setSoftLock(false);
  backpackOpen = true; backpackOpenRec = rec;
  document.body.classList.add('backpack-open');
  backpackEl.classList.add('open'); backpackEl.setAttribute('aria-hidden', 'false');
  upperEl.classList.add('open'); titleEl.classList.add('open');
  for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space']) keys[k] = false;
  primaryHeld = false;
  if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  locked = false;
  syncOverlay(); renderBackpackUI();
  return true;
}

function closeBackpack(relock = true) {
  if (!backpackOpen) return;
  backpackOpen = false; backpackOpenRec = null;
  document.body.classList.remove('backpack-open');
  backpackEl.classList.remove('open'); backpackEl.setAttribute('aria-hidden', 'true');
  if (!invOpen) { upperEl.classList.remove('open'); titleEl.classList.remove('open'); }
  if (drag) { endDragVisuals(); drag = null; }
  if (relock) requestLock();
  syncOverlay();
}

function withdrawBackpackToInventory(rec, bpIndex, invIndex) {
  if (!rec || !backpacks.includes(rec) || !Number.isInteger(bpIndex) || bpIndex < 0 || bpIndex >= BACKPACK_SLOTS) return false;
  if (!Number.isInteger(invIndex) || invIndex < 0 || invIndex >= inv.length) return false;
  const stack = rec.items[bpIndex]; if (!stack || stack.count <= 0) return false;
  const dst = inv[invIndex], max = ITEMS[stack.id].stack || 1;
  if (dst && dst.id !== stack.id) return false;
  const room = dst ? Math.max(0, max - dst.count) : max;
  const take = Math.min(stack.count, room);
  if (take <= 0) return false;
  if (dst) dst.count += take; else inv[invIndex] = { id: stack.id, count: take };
  stack.count -= take;
  if (stack.count <= 0) rec.items[bpIndex] = null;
  renderSlots(); renderBackpackUI();
  publishBackpackItems(rec);
  return true;
}

function depositInventorySlotToBackpack(srcSlot, rec, bpIndex) {
  if (!rec || !backpacks.includes(rec) || !Number.isInteger(bpIndex) || bpIndex < 0 || bpIndex >= BACKPACK_SLOTS) return false;
  const item = inv[srcSlot]; if (!item || item.count <= 0) return false;
  const dst = rec.items[bpIndex], max = ITEMS[item.id].stack || 1;
  if (dst && dst.id !== item.id) return false;
  const room = dst ? Math.max(0, max - dst.count) : max;
  const move = Math.min(item.count, room);
  if (move <= 0) return false;
  if (dst) dst.count += move; else rec.items[bpIndex] = { id: item.id, count: move };
  item.count -= move; if (item.count <= 0) inv[srcSlot] = null;
  renderSlots(); renderBackpackUI();
  publishBackpackItems(rec);
  return true;
}

function takeAllBackpackItems(rec = backpackOpenRec) {
  if (!rec || !backpacks.includes(rec)) return 0;
  let total = 0;
  for (let i = 0; i < rec.items.length; i++) {
    const stack = rec.items[i]; if (!stack || stack.count <= 0) continue;
    let room = inventoryFreeFor(stack.id);
    const take = Math.min(stack.count, room);
    if (take <= 0) continue;
    addItem(stack.id, take);
    stack.count -= take; total += take;
    if (stack.count <= 0) rec.items[i] = null;
  }
  if (total > 0) { renderSlots(); renderBackpackUI(); publishBackpackItems(rec); }
  return total;
}

if (backpackTakeAllBtn) backpackTakeAllBtn.addEventListener('click', () => takeAllBackpackItems());

const backpackAPI = {
  get all() { return backpacks; },
  get open() { return backpackOpen; },
  get openId() { return backpackOpenRec ? backpackOpenRec.uid : null; },
  get config() { return { slots: BACKPACK_SLOTS, lifetimeMs: BACKPACK_LIFETIME_MS, reach: BACKPACK_REACH }; },
  openBag: openBackpack, close: closeBackpack, underCrosshair: backpackUnderCrosshair,
  takeAll: takeAllBackpackItems, withdraw: withdrawBackpackToInventory, deposit: depositInventorySlotToBackpack,
};
const corpseAPI = {
  get active() { return corpseLimbs; },
  get stats() { return { ...CORPSE_STATS, active: corpseLimbs.length, lastParts: CORPSE_STATS.lastParts.slice() }; },
  get duration() { return CORPSE_DURATION; },
};

function tryPlaceDeployable() {
  const id = heldDeployableId();
  if (!id) return false;
  updateDeploy(0); // make sure the preview is this frame's snapped candidate
  const cand = DEPLOY.preview;
  if (!cand || cand.type !== id || !cand.valid) return false;
  let rec = null;
  if (id === 'door') rec = placeDoor(cand);
  else if (id === 'ladder') rec = placeLadder(cand);
  else if (id === 'furnace') rec = placeFurnace(cand);
  if (!rec) return false;
  const slot = HOTBAR_START + selected;
  const it = inv[slot];
  if (!it || it.id !== id) return false;
  it.count--;
  if (it.count <= 0) {
    inv[slot] = null;
    renderSlots();
    equipViewmodel(null);
  } else {
    renderSlots();
  }
  updateDeploy(0);
  return true;
}

function updateDeploy(dt) {
  // Existing deployables keep animating even while the preview is hidden.
  for (const rec of DEPLOY.placed) if (rec.type === 'door') updateDoor(rec, dt);
  // Furnace clocks advance in real play time; dt=0 only refreshes visuals.
  tickFurnaces(dt);
  const id = heldDeployableId();
  if (!id) {
    DEPLOY.preview = null;
    if (DEPLOY.ghost) DEPLOY.ghost.visible = false;
    return;
  }
  camera.updateMatrixWorld(true);
  _deployRay.setFromCamera(_deployCenter, camera);
  const cand = deployCandidateFor(id, _deployRay.ray);
  DEPLOY.preview = cand;
  if (!cand) {
    if (DEPLOY.ghost) DEPLOY.ghost.visible = false;
    return;
  }
  const ghost = ensureDeployGhost(cand.type);
  ghost.visible = true;
  ghost.position.set(cand.x, cand.base, cand.z);
  ghost.rotation.set(0, cand.yaw, 0);
  if (ghost.userData.hinge) ghost.userData.hinge.rotation.y = 0;
  // Identical colors to the building pieces' ghost: green valid, red blocked.
  buildGhostMat.color.setHex(cand.valid ? 0x3dff88 : 0xff4455);
}

const deployAPI = {
  get placed() { return DEPLOY.placed; },
  get preview() { return DEPLOY.preview; },
  get ghost() { return DEPLOY.ghost; },
  get ghostVisible() { return !!(DEPLOY.ghost && DEPLOY.ghost.visible); },
  get doorDuration() { return DOOR_ANIM_TIME; },
  get doorOpenAngle() { return DOOR_OPEN_ANGLE; },
  get reach() { return DOOR_REACH; },
  get ladderConfig() {
    return { width: LADDER_W, height: LADDER_H, standoff: LADDER_STANDOFF, bottomGap: LADDER_BOTTOM_GAP,
      zoneHalfWidth: LADDER_ZONE_HALF_WIDTH, zoneDepth: LADDER_ZONE_DEPTH, zoneBelow: LADDER_ZONE_BELOW,
      moveSpeed: LADDER_MOVE_SPEED, viscosity: LADDER_VISCOSITY, jumpSpeed: LADDER_JUMP_SPEED };
  },
  get ladderActive() {
    const z = ladderZoneAt(pos.x, pos.y, pos.z);
    return z ? { id: z.rec.id, u: z.u, depth: z.depth, along: z.along } : null;
  },
  get ladderLaunch() { return ladderLaunch; },
  get ladderJumpAge() { return ladderJumpTicks; },
  held: heldDeployableId,
  place: tryPlaceDeployable,
  interact: tryToggleDoor,
  toggleDoor: (id) => {
    const d = DEPLOY.placed.find((q) => q.id === id);
    if (!d || d.type !== 'door') return false;
    toggleDoor(d);
    return true;
  },
  // ---- clay furnace API ----
  get furnaces() { return FURNACES; },
  get furnaceConfig() {
    return {
      width: FURNACE_WIDTH, height: FURNACE_HEIGHT, grid: FURNACE_GRID, colliderRadius: FURNACE_COLLIDER_RADIUS,
      burnSecondsForFullStack: FURNACE_BURN_SECONDS, woodCapacity: FURNACE_WOOD_CAPACITY,
      woodPerSecond: FURNACE_WOOD_PER_SECOND, charcoalFromFullStack: FURNACE_CHARCOAL_FROM_FULL,
      charcoalPerWood: FURNACE_CHARCOAL_PER_WOOD, inputSlots: 2, outputSlots: 3,
      oreKinds: FURNACE_ORE_KINDS.slice(), outputKinds: FURNACE_OUTPUT_KINDS.slice(),
      recipes: Object.fromEntries(Object.entries(FURNACE_RECIPES).map(([k, r]) => [k, { ...r }])),
      smeltSecondsPerItem: { ...FURNACE_SMELT_TIME },
    };
  },
  get openFurnaceId() { return furnaceOpenRec ? furnaceOpenRec.id : null; },
  get open() { return furnaceOpen; },
  get radialOpen() { return furnaceRadialOpen; },
  get radialHi() { return furnaceRadialHi; },
  get radialConfig() { return { holdTime: FURNACE_HOLD_TIME, options: 2 }; },
  get heldGesture() { return furnaceHold ? { furnaceId: furnaceHold.rec.id, t: furnaceHold.t, active: furnaceHold.active } : null; },
  furnace: (id) => FURNACES.find((f) => f.id === id) || furnaceOpenRec || FURNACES[0] || null,
  openFurnace, closeFurnace, tryOpenFurnace,
  openFurnaceRadial, closeFurnaceRadial, pickUpFurnace, spawnDroppedStack,
  toggleFurnace: (recOrId, force) => {
    const rec = typeof recOrId === 'object' ? recOrId : FURNACES.find((f) => f.id === recOrId);
    return furnaceToggle(rec, force);
  },
  takeOutputs: (recOrId) => collectFurnaceOutputs(typeof recOrId === 'object' ? recOrId : FURNACES.find((f) => f.id === recOrId)),
  tickFurnace: (recOrId, seconds) => {
    const rec = typeof recOrId === 'object' ? recOrId : FURNACES.find((f) => f.id === recOrId);
    if (!rec) return null;
    simulateFurnace(rec, seconds); renderFurnaceUI();
    if (MP && !applyingRemote) MP.publishFurnace(rec);
    return rec;
  },
  tickFurnaces: (dt) => { tickFurnaces(dt); },
  deposit: (srcSlot, kind, index) => {
    const el = furnaceSlotEls.find((q) => q.dataset.furnaceSlot === kind && Number(q.dataset.index) === index);
    return el ? depositInventorySlotToFurnace(srcSlot, el) : false;
  },
  withdraw: (kind, index, invIndex) => withdrawFurnaceStack({ furnace: furnaceOpenRec, kind, index }, invIndex),
  furnaceUnderCrosshair,
  update: (dt = 0) => updateDeploy(dt),
};

// == BUILD SYSTEM END ==

// ---- Dropped items & pickup ----
const dropped = []; // { id, mesh, vel, sleeping }
const PICKUP_DIST = 2.6;
let target = null;
const pickupTmp = new THREE.Vector3();

// World mesh for a dropped item. Tools, every resource chunk, wood and the
// building plan each have their real model; unknown future items keep the
// old small wooden stand-in.
function buildItemMesh(id) {
  if (id === 'axe') return buildAxeMesh(1);
  if (id === 'pickaxe') return buildPickaxeMesh(1);
  if (id === 'bow') return buildBowMesh(1);
  if (id === 'arrow') return buildArrowMesh(1);
  if (id === 'furnace') {
    const root = buildFurnaceModel({ scale: 1, withLight: false }).root;
    root.userData.pickupCenter = { x: 0, y: 0.68, z: 0 };
    return root;
  }
  const modelled = ITEM_MODELS.buildItemMesh(id);
  if (modelled) return modelled;
  const mat = new THREE.MeshStandardMaterial({ color: 0x8a6240, roughness: 1, metalness: 0 });
  capFog(mat);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.16, 0.16), mat);
  return mesh;
}

// ---- Thrown items -------------------------------------------------------
// Dragging an item out of the inventory throws it rather than teleporting it
// to wherever the cursor happens to point: a physics object leaves the hand
// with a small forward speed, arcs under gravity, bounces off trunks and
// structures, and comes to rest on the ground or on a wall top.
const THROW_SPEED = 4.0; // small starting speed along the view direction
const THROW_LIFT = 0.9;  // a touch of upward component so the item arcs
const ITEM_GRAV = 9.8;   // m/s^2; independent of the player's GRAVITY
const ITEM_R = 0.12;     // collision radius of a thrown item

const _throwDir = new THREE.Vector3();

function throwItem(slot) {
  const item = inv[slot];
  if (!item) return;
  inv[slot] = null;
  camera.getWorldDirection(_throwDir);
  const mesh = buildItemMesh(item.id);
  mesh.position.copy(pos);
  mesh.position.y += 1.35; // chest height
  mesh.position.addScaledVector(_throwDir, 0.45); // just ahead of the hand
  mesh.rotation.order = 'YXZ';
  mesh.rotation.set(Math.random() * Math.PI, Math.random() * Math.PI, 0);
  scene.add(mesh);
  const vel = _throwDir.clone().multiplyScalar(THROW_SPEED);
  vel.y = THROW_LIFT;
  // Keep the whole stack count so picking the item back up returns it all.
  const rec = { id: item.id, count: item.count, mesh, vel, sleeping: false };
  dropped.push(rec);
  if (MP && !applyingRemote) MP.publishDropAdd(rec);
  renderSlots();
}

function restItem(it) {
  it.vel.set(0, 0, 0);
  it.sleeping = true;
  if (it.mesh.userData && it.mesh.userData.restUpright) {
    // Stoves/furnaces stay standing upright on their base.
    it.mesh.rotation.set(0, Math.random() * Math.PI * 2, 0);
  } else {
    it.mesh.rotation.set(Math.PI / 2, Math.random() * Math.PI * 2, 0); // lie flat
  }
  if (MP && !applyingRemote && !it.remote && it.netUid) MP.publishDropUpdate(it, true);
}

function itemRestLift(mesh) {
  const lift = mesh && mesh.userData ? mesh.userData.restLift : undefined;
  return Number.isFinite(lift) ? lift : ITEM_R;
}

// Resolve a thrown item against solid colliders. Returns true when it came
// to rest on something other than the ground (a wall top), so the ground
// landing below is skipped.
function resolveItemColliders(it) {
  const p = it.mesh.position, v = it.vel;
  const yTop = p.y + ITEM_R, yBot = p.y - ITEM_R;
  for (const c of nearbyColliders(p.x, p.z)) {
    if (c.t === 2) continue; // low deadwood: the item lands on the ground beside it
    if (c.t === 0) {
      pushOutCircle(c.x, c.z, c.r, ITEM_R, p, v);
    } else if (c.t === 3) {
      for (const lv of c.levels) {
        if (lv.y >= yBot - 0.05 && lv.y <= yTop + 0.05) resolvePolygon(lv.poly, ITEM_R, p, v);
      }
    } else if (c.t === 4) {
      if (c.y0 !== undefined && (yTop < c.y0 || yBot > c.y1)) continue;
      // Landing on a wall top: descending while over the box footprint.
      if (v.y <= 0 && p.y - ITEM_R <= c.y1 + 0.03 && p.y - ITEM_R > c.y1 - 0.5) {
        const dx = p.x - c.x, dz = p.z - c.z;
        const lx = dx * c.cs - dz * c.sn, lz = dx * c.sn + dz * c.cs;
        if (Math.abs(lx) <= c.hx + ITEM_R && Math.abs(lz) <= c.hz + ITEM_R) {
          p.y = c.y1 + itemRestLift(it.mesh);
          restItem(it);
          return true;
        }
      }
      pushOutBox(c, ITEM_R, p, v);
    } else if (c.t === 5) {
      if (c.y0 !== undefined && (yTop < c.y0 || yBot > c.y1)) continue;
      resolvePolygon(c.poly, ITEM_R, p, v);
    }
  }
  return false;
}

function updateThrown(dt) {
  for (const it of dropped) {
    if (it.sleeping) continue;
    // Remote detached arrows normally follow their owner's throttled
    // drop:update stream (see updateRemoteDrops). Only fall back to local
    // simulation if that owner has actually left the room.
    if (it.remote && !(it.detached && MP && !MP.isPlayerPresent(it.netOwner))) continue;
    it.vel.y -= ITEM_GRAV * dt;
    it.mesh.position.addScaledVector(it.vel, dt);
    it.mesh.rotation.x += 7 * dt; // tumble while airborne
    it.mesh.rotation.z += 5 * dt;
    const p = it.mesh.position;
    if (resolveItemColliders(it)) continue;
    const gy = groundAt(p.x, p.z);
    const lift = itemRestLift(it.mesh);
    if (p.y - lift <= gy) {
      p.y = gy + lift;
      restItem(it);
    }
  }
}

function updatePickupUI() {
  if (invOpen || !hasPointerControl() || (dropped.length === 0 && backpacks.length === 0)) {
    target = null;
    targetBackpack = null;
    pickupEl.style.display = 'none';
    return;
  }
  camera.getWorldDirection(pickupTmp);
  const fx = pickupTmp.x, fy = pickupTmp.y, fz = pickupTmp.z;
  let best = null, bestD = PICKUP_DIST;
  // Measure from the eye, not the feet: the view direction comes from the eye,
  // so mixing origins tilted the cone and made aiming at a nearby ground item
  // miss (task 10).
  for (const it of dropped) {
    // Tall upright items (dropped furnace) are targeted at their body centre,
    // not their ground-level origin pivot.
    const pc = it.mesh.userData && it.mesh.userData.pickupCenter;
    const dx = it.mesh.position.x + (pc ? pc.x : 0) - pos.x;
    const dy = it.mesh.position.y + (pc ? pc.y : 0) - (pos.y + EYE_HEIGHT);
    const dz = it.mesh.position.z + (pc ? pc.z : 0) - pos.z;
    const dist = Math.hypot(dx, dy, dz);
    if (dist > PICKUP_DIST) continue;
    // Must be roughly in front of the view, not just nearby.
    if ((dx * fx + dy * fy + dz * fz) / dist < 0.85) continue;
    if (dist < bestD) { bestD = dist; best = it; }
  }
  target = best;
  targetBackpack = null;
  if (target) {
    const n = target.count > 1 ? ' Ã—' + target.count : '';
    pickupEl.innerHTML = 'Press <b>E</b> to pick up ' + ITEMS[target.id].name + n;
    pickupEl.style.display = 'block';
  } else {
    targetBackpack = backpackUnderCrosshair();
    if (targetBackpack) {
      pickupEl.innerHTML = 'Press <b>E</b> to loot ' + (targetBackpack.ownerName || 'Wanderer') + "'s Backpack";
      pickupEl.style.display = 'block';
    } else pickupEl.style.display = 'none';
  }
}

function tryPickup() {
  if (!target) return false;
  const slot = addItem(target.id, target.count);
  if (slot < 0) return false; // inventory full: the item stays on the ground
  if (MP && !applyingRemote) MP.publishDropRemove(target);
  scene.remove(target.mesh);
  dropped.splice(dropped.indexOf(target), 1);
  // Ammo picked back up stays in its inventory stack; it should not yank the
  // bow out of the player's hands just because the stack lives on the hotbar.
  if (slot >= HOTBAR_START && target.id !== 'arrow') selectHotbar(slot - HOTBAR_START);
  return true;
}

// ---------------- Bow & arrows ----------------
// The bow occupies hotbar slot 3 and starts with a stack of 40 arrows in slot
// 4. Holding RMB loads/chambers one arrow (magazine capacity 1) and pulls the
// string over BOW.drawTime; clicking LMB while RMB is still held fires only
// once that pull is complete. The released arrow is a real ballistic mesh
// which flies until it enters terrain or a solid, then stays embedded and is
// registered with the same `dropped` records used by E-pickup and drag-drop.
const ARROW_SPEED = 46 * 3;    // 138 m/s: fired arrows launch at triple the previous 46 m/s
const ARROW_GRAVITY = 9.8;     // m/s^2 drop along the flight
const ARROW_RADIUS = 0.035;    // collision skin around the arrowhead
const ARROW_EMBED = 0.075;     // metres the head goes into the struck surface
const ARROW_LEN = 1.1;         // world arrow length (0.55 either side of origin)
const ARROW_MAX_AGE = 30;      // safety cleanup for arrows lost off-world
const ARROW_DAMAGE_BODY = 40;
const ARROW_DAMAGE_HEADSHOT = 80;
const flyingArrows = [];
const ARROW_HIT_STATS = {
  hits: 0, bodyHits: 0, headshotHits: 0, confirmedHits: 0,
  lastTarget: null, lastTargetName: null, lastZone: null, lastDamage: null,
  lastPoint: null, lastUid: null, lastServerHealth: null, lastMesh: null,
};
const _arrowDir = new THREE.Vector3();
const _arrowZ = new THREE.Vector3(0, 0, 1);

function countArrows() {
  let n = 0;
  for (const it of inv) if (it && it.id === 'arrow') n += it.count;
  return n;
}

// Move one physical arrow from the inventory into the bow's size-one chamber.
function consumeArrowFromInventory() {
  for (let i = 0; i < inv.length; i++) {
    const it = inv[i];
    if (!it || it.id !== 'arrow' || it.count <= 0) continue;
    it.count--;
    if (it.count <= 0) inv[i] = null;
    renderSlots();
    return true;
  }
  return false;
}

function startBowDraw() {
  if (!hasPointerControl() || invOpen || BUILD.mode === 'build' || vmId !== 'bow' || BOW.drawing) return false;
  BOW.rmbHeld = true;
  if (BOW.chambered <= 0) {
    if (!consumeArrowFromInventory()) {
      return false;
    }
    BOW.chambered = 1; // loading the imaginary magazine as the pull starts
  }
  BOW.drawing = true;
  BOW.drawT = 0;
  BOW.ready = false;
  return true;
}

function releaseBowDraw() {
  BOW.rmbHeld = false;
  if (BOW.drawing) {
    BOW.returnT = Math.max(BOW.returnT, THREE.MathUtils.clamp(BOW.drawT / BOW.drawTime, 0, 1));
    BOW.drawing = false; BOW.drawT = 0; BOW.ready = false;
  }
}

function updateBow(dt) {
  if (vmId !== 'bow' || !hasPointerControl() || invOpen || BUILD.mode === 'build') {
    // Losing focus/opening inventory/equipping another item cancels the pull.
    // The arrow stays chambered (already removed from the inventory).
    if (BOW.drawing || BOW.rmbHeld) {
      if (BOW.drawing) BOW.returnT = Math.max(BOW.returnT, THREE.MathUtils.clamp(BOW.drawT / BOW.drawTime, 0, 1));
      BOW.rmbHeld = false; BOW.drawing = false; BOW.drawT = 0; BOW.ready = false;
    }
    return;
  }
  if (BOW.lastShotAge < 1e3) BOW.lastShotAge += dt;
  if (BOW.rmbHeld && BOW.drawing && BOW.chambered > 0) {
    BOW.drawT = Math.min(BOW.drawTime, BOW.drawT + dt);
    if (BOW.drawT >= BOW.drawTime) {
      BOW.ready = true;
    }
  }
}

// Return the collider containing an arrow-stop point, or null. Uses the same
// world colliders as player/item physics, with a thin arrowhead skin. The
// returned record lets a stuck arrow keep watching the host it bit into.
function arrowPointHitsSolid(x, y, z) {
  for (const c of nearbyColliders(x, z)) {
    if (c.t === 0) {
      if (c.r <= 0) continue; // felled tree's disabled trunk collider
      if (c.topY !== undefined && y > c.topY) continue;
      const dx = x - c.x, dz = z - c.z, rr = c.r + ARROW_RADIUS;
      if (dx * dx + dz * dz <= rr * rr) return c;
    } else if (c.t === 3) {
      // Rock: topSurfaceAt uses the exact rendered triangles, so both the top
      // and the sloped flanks of the visible boulder stop the arrow.
      if (c.tris) {
        const s = topSurfaceAt(c.tris, x, z);
        if (s && y <= s.y + ARROW_RADIUS && y >= sampleTerrain(c.x, c.z) - 1.2) return c;
      }
    } else if (c.t === 2) {
      if (c.alive === false) continue;
      if (c.tris) {
        const s = topSurfaceAt(c.tris, x, z);
        if (!s) continue;
        const girth = Math.max(c.r0, c.r1) * 2.6;
        if (y <= s.y + ARROW_RADIUS && y >= s.y - girth) return c;
      }
    } else if (c.t === 4) {
      if (c.y0 !== undefined && (y < c.y0 - ARROW_RADIUS || y > c.y1 + ARROW_RADIUS)) continue;
      const dx = x - c.x, dz = z - c.z;
      const lx = dx * c.cs - dz * c.sn, lz = dx * c.sn + dz * c.cs;
      if (Math.abs(lx) <= c.hx + ARROW_RADIUS && Math.abs(lz) <= c.hz + ARROW_RADIUS) return c;
    } else if (c.t === 5) {
      if (c.y0 !== undefined && (y < c.y0 - ARROW_RADIUS || y > c.y1 + ARROW_RADIUS)) continue;
      if (!pointInPoly([x, z], c.poly)) continue;
      const [qx, qz] = closestOnPoly(c.poly, x, z);
      if ((x - qx) * (x - qx) + (z - qz) * (z - qz) <= ARROW_RADIUS * ARROW_RADIUS || pointInPoly([x, z], c.poly)) return c;
    }
  }
  return null;
}

// Highest terrain/floor surface below an arrow coming from `fromY`. Floors
// above the current arrow height are ceilings/overhangs and are ignored, so a
// low shot under a slab does not stick to the sky-facing top overhead.
function groundBelowArrow(x, z, fromY) {
  let h = sampleTerrain(x, z);
  for (const f of floorRegions) {
    if (f.top > fromY + ARROW_RADIUS || f.top <= h) continue;
    if (floorRegionContains(f, x, z)) h = f.top;
  }
  return h;
}

// Like groundBelowArrow, but remembers which building floor supplied the
// height; terrain itself is permanent and has no removable host.
function groundSupportBelowArrow(x, z, fromY) {
  let h = sampleTerrain(x, z), host = null;
  for (const f of floorRegions) {
    if (f.top > fromY + ARROW_RADIUS || f.top <= h) continue;
    if (floorRegionContains(f, x, z)) { h = f.top; host = f; }
  }
  return { y: h, host };
}

// Find the collider or floor at a recorded arrow impact point. Used both at
// impact and when a remote/snapshot arrow needs to rebuild its local host
// reference from serialized metadata.
function classifyArrowSupport(x, y, z) {
  const c = arrowPointHitsSolid(x, y, z);
  if (c) return { kind: 'collider', ref: c };
  for (const f of floorRegions) {
    if (Math.abs(y - f.top) <= 0.09 && floorRegionContains(f, x, z)) return { kind: 'floor', ref: f };
  }
  return null;
}

function arrowSupportIsAlive(rec) {
  if (!rec.supportKind || rec.supportKind === 'terrain') return true;
  const ref = rec.supportRef;
  if (!ref) return false;
  if (rec.supportKind === 'floor') return floorRegions.includes(ref);
  if (rec.supportKind === 'collider') {
    if (!colliders.includes(ref)) return false;
    if (ref.t === 2 && ref.alive === false) return false;
    if (ref.t === 0 && ref.r <= 0) return false;
    return true;
  }
  return true;
}

function spawnPlayerArrow() {
  camera.getWorldDirection(_arrowDir);
  _arrowDir.normalize();
  const tip = camera.position.clone().addScaledVector(_arrowDir, 0.62);
  const mesh = buildArrowMesh(1);
  mesh.userData.isArrowProjectile = true;
  scene.add(mesh);
  const a = {
    tip, vel: _arrowDir.clone().multiplyScalar(ARROW_SPEED), mesh, age: 0,
    dir: _arrowDir.clone(),
  };
  // Start with the mesh centred behind the tip along the launch direction.
  mesh.position.copy(tip).addScaledVector(_arrowDir, -ARROW_LEN * 0.5);
  mesh.quaternion.setFromUnitVectors(_arrowZ, _arrowDir);
  flyingArrows.push(a);
  if (MP && !applyingRemote) MP.publishArrowLaunch(a);
  return a;
}

function stickArrow(a, hitX, hitY, hitZ, options = {}) {
  // Every arrow landing (ground, tree, rock, building...) throws the same
  // bright spark burst as a successful axe/pickaxe contact, from the exact
  // impact point and back out along the incoming trajectory.
  const incoming = a.vel.lengthSq() > 1e-9 ? a.vel.clone().normalize() : a.dir.clone().normalize();
  if (!options.impactPlayer) {
    spawnToolSparks(new THREE.Vector3(hitX, hitY, hitZ), incoming.negate(), 'arrow', 'arrow-landing', 15);
  }
  const d = a.vel.clone().normalize();
  if (!Number.isFinite(d.x) || d.lengthSq() < 0.5) d.copy(a.dir);
  a.dir.copy(d);
  // The tracked point is the arrow point. Embed it by ARROW_EMBED along the
  // flight direction and put the shaft's centre back from it by half length.
  const tipX = hitX + d.x * ARROW_EMBED, tipY = hitY + d.y * ARROW_EMBED, tipZ = hitZ + d.z * ARROW_EMBED;
  a.mesh.position.set(tipX - d.x * ARROW_LEN * 0.5, tipY - d.y * ARROW_LEN * 0.5, tipZ - d.z * ARROW_LEN * 0.5);
  a.mesh.quaternion.setFromUnitVectors(_arrowZ, d);
  a.tip.set(tipX, tipY, tipZ);
  a.vel.set(0, 0, 0);
  // Landed arrows join the ordinary dropped-item list: E pickup adds one
  // arrow back to the inventory, and sleeping records are skipped by throw
  // physics while remaining valid pickup targets.
  const rec = { id: 'arrow', count: 1, mesh: a.mesh, vel: new THREE.Vector3(), sleeping: true, stuck: true, arrow: true };
  if (options.impactPlayer) rec.playerHit = true;
  if (!options.impactPlayer) {
    // Remember exactly what stopped this arrow and where it bit. If that host
    // is removed, felled, opened, broken, mined or otherwise lost, the arrow
    // is released from this point and falls as an ordinary physics drop.
    rec.supportPoint = [hitX, hitY, hitZ];
    const host = options.support || classifyArrowSupport(hitX, hitY, hitZ);
    rec.supportKind = host ? host.kind : 'terrain';
    if (host) rec.supportRef = host.ref;
  }
  if (options.attachedTo && MP) {
    // Remember where the arrow entered this player in the player's own frame,
    // not in world space. Every client can then move/rotate the arrow with the
    // avatar without the shooter having to stream a new position.
    const anchor = MP.capturePlayerEmbed(options.attachedTo, a.mesh.position, a.mesh.quaternion);
    if (anchor) { rec.stuckTo = options.attachedTo; rec.embedPos = anchor.pos; rec.embedQuat = anchor.quat; }
  }
  if (a.netDropUid) rec.netUid = a.netDropUid;
  dropped.push(rec);
  if (MP && !applyingRemote) MP.publishArrowStick(a, rec);
  const i = flyingArrows.indexOf(a);
  if (i >= 0) flyingArrows.splice(i, 1);
}

function updateArrows(dt) {
  for (let i = flyingArrows.length - 1; i >= 0; i--) {
    const a = flyingArrows[i];
    a.age += dt;
    const speed = a.vel.length();
    const steps = Math.max(1, Math.ceil((speed * dt) / 0.10));
    const sdt = dt / steps;
    let stuck = false;
    for (let s = 0; s < steps; s++) {
      const px = a.tip.x, py = a.tip.y, pz = a.tip.z;
      a.vel.y -= ARROW_GRAVITY * sdt;
      const nx = px + a.vel.x * sdt, ny = py + a.vel.y * sdt, nz = pz + a.vel.z * sdt;
      // Player-hit registration is deliberately absent here. In multiplayer
      // the room's tick advances the authoritative arrow and sweeps its own
      // player volumes; a `player:hit` reply stops/adopts the arrow on every
      // client. This local loop only settles misses against static world
      // geometry and reports that world contact as a non-player arrow:stick.
      const solid = arrowPointHitsSolid(nx, ny, nz);
      if (solid) {
        stickArrow(a, nx, ny, nz, { support: { kind: 'collider', ref: solid } });
        stuck = true; break;
      }
      const ground = groundSupportBelowArrow(nx, nz, py);
      if (ny <= ground.y) {
        stickArrow(a, nx, ground.y, nz, { support: ground.host ? { kind: 'floor', ref: ground.host } : null });
        stuck = true; break;
      }
      a.tip.set(nx, ny, nz);
    }
    if (stuck) continue;
    if (a.age > ARROW_MAX_AGE || a.tip.y < -200) {
      if (MP && !applyingRemote) MP.publishArrowCancel(a);
      scene.remove(a.mesh);
      flyingArrows.splice(i, 1);
      continue;
    }
    const d = a.vel.clone().normalize();
    a.dir.copy(d);
    a.mesh.position.copy(a.tip).addScaledVector(d, -ARROW_LEN * 0.5);
    a.mesh.quaternion.setFromUnitVectors(_arrowZ, d);
  }
}

// Release an arrow from a host that no longer exists. The arrow keeps its
// last world transform and becomes an ordinary gravity-driven dropped item;
// every client runs the same local physics from the shared rest position.
function detachArrow(rec, reason = 'support-gone') {
  if (!rec || !rec.arrow || rec.detached) return false;
  rec.detached = true;
  rec.detachReason = reason;
  rec.stuck = false;
  rec.sleeping = false;
  delete rec.stuckTo; delete rec.embedPos; delete rec.embedQuat;
  if (!rec.vel) rec.vel = new THREE.Vector3();
  rec.vel.set(0, 0, 0); // gravity alone takes it straight down from the host
  if (MP && !applyingRemote && rec.netUid) MP.publishDropUpdate(rec, true);
  return true;
}

// Watch every still-attached world/embedded arrow for a vanished host. This
// covers shooter-owned arrows on the local client and remote/snapshot copies
// alike, so no viewer is left with an arrow floating where a wall, furnace,
// ladder host, tree, node, log, crate-like prop or player used to be.
function updateArrowSupports() {
  for (const rec of dropped.slice()) {
    if (!rec.arrow || rec.detached) continue;
    if (rec.stuckTo) {
      if (!MP || !MP.playerCanCarryArrow(rec.stuckTo)) detachArrow(rec, 'player-gone');
      continue;
    }
    if (rec.supportKind && rec.supportKind !== 'terrain' && !arrowSupportIsAlive(rec)) {
      detachArrow(rec, 'host-gone');
    }
  }
}

function tryFireBow() {
  if (!hasPointerControl() || invOpen || BUILD.mode === 'build' || vmId !== 'bow') return false;
  // Only a click made while RMB is still held and after the arrow is fully
  // pulled back launches it. Early clicks are ignored (not queued).
  if (!BOW.rmbHeld || !BOW.drawing || !BOW.ready || BOW.chambered < 1 || BOW.drawT < BOW.drawTime) return false;
  BOW.chambered = 0; // firing empties the size-one magazine
  BOW.returnT = 1; // hold the aimed pose on this frame, then ease down to rest
  BOW.drawing = false;
  BOW.ready = false;
  BOW.drawT = 0;
  BOW.shots++;
  BOW.lastShotAge = 0;
  if (vmBowArrow) vmBowArrow.visible = false;
  spawnPlayerArrow();
  return true;
}

window.addEventListener('mouseup', (e) => {
  if (e.button === 2) releaseBowDraw();
  if (e.button === 0) primaryHeld = false;
});
window.addEventListener('blur', () => {
  BOW.rmbHeld = false;
  primaryHeld = false;
  if (BOW.drawing) {
    BOW.returnT = Math.max(BOW.returnT, THREE.MathUtils.clamp(BOW.drawT / BOW.drawTime, 0, 1));
    BOW.drawing = false; BOW.drawT = 0; BOW.ready = false;
  }
});

// ---------------- Chopping trees ----------------
// Left-click swings the held axe. When the slash lands, a ray from the screen
// centre tests the trunk instanced mesh; a hit deposits a cut-mark decal on
// the trunk, one wood into the inventory, and chips the tree's health. At
// zero health the tree tips away from the chopper, lies on the ground, then
// shrinks out of existence. Fallen logs take the same swing: ten hits grind
// them into the ground, decal and wood included, and the log shrinks away.

const CHOP_REACH = 4.0;    // metres from the eye to the struck surface
// Tree total: 1000 wood, delivered as 50 per axe hit across the 20-hit chop.
const TREE_WOOD_TOTAL = 1000;
const TREE_WOOD_PER_HIT = TREE_WOOD_TOTAL / CHOP_HITS;
// A tool can start one swing per interval. Holding LMB repeats at this rate;
// the slash animation finishes earlier, leaving a short recovery beat.
const SWING_CFG = {
  axe: { interval: 1.0, duration: 0.40, impact: 0.50 },
  pickaxe: { interval: 1.5, duration: 0.56, impact: 0.46 },
};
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
  const tool = (vmId === 'axe' || vmId === 'pickaxe') ? vmId : null;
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
      if (swingTool === 'pickaxe') pickaxeHit(); else chopHit();
    }
    if (swingT >= 1) { swingT = -1; swingTool = null; }
  }
  // Held LMB: as soon as the cadence cooldown expires, start the next swing.
  if (primaryHeld && tool && swingT < 0 && swingCooldown <= 0) startSwing();
}

// The cut mark: an irregular gouge â€” dark shadowed rim around lighter fresh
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
  hit.object.getMatrixAt(hit.instanceId, _dm);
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
      const t = S.trees[h.instanceId];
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
// stone1000 â†’ mostly71/72 per hit; metal600 â†’43/42 + rare high-quality at hits
// 7 and14 (2 total); sulfur300 â†’22/21 per hit; high-quality metal gives 400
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
    scene.remove(node.mesh);
    if (node.collider) removeCollider(node.collider);
  }
  if (MP && !applyingRemote) MP.hitResource(node, hit.point, chopRay.ray.direction);
}

function startFell(tree, dir = null) {
  if (tree.state !== 'alive') return;
  tree.state = 'falling';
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
    tree.bbMesh.setMatrixAt(tree.inst, _zeroM);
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
    // M = T(pivot) Â· R(axis, Î¸) Â· T(-pivot) Â· M0, with a uniform shrink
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

// ---------------- Loop ----------------
const clock = new THREE.Clock();

function bowTipNdcNow() {
  if (!vmBowArrow || !vmBowArrow.visible) return null;
  const tip = vmBowArrow.getObjectByName('arrowTip');
  if (!tip) return null;
  const p = tip.getWorldPosition(new THREE.Vector3());
  camera.updateMatrixWorld(true);
  const ndc = p.clone().project(camera);
  return { x: ndc.x, y: ndc.y, z: ndc.z };
}

// ---------------- Multiplayer (WebSocket shared world) ----------------
// The server owns one shared room: world mutations, tree/node health, server-
// side furnace clocks and the day/night clock. Each client is authoritative
// only over its own player state and the short physics life of objects it
// threw or fired; those stream to everyone else and become shared world
// records when they come to rest. Late joiners receive a complete snapshot.
function createGameMultiplayer() {
  const S = {
    id: null, name: '', color: '#4f8fc0', room: 'main', online: false,
    status: 'connecting', statusLabel: 'Connecting…', everWelcomed: false,
    players: new Map(), peerBuilds: new Map(), peerDeploys: new Map(),
    localSeq: 1, stateTimer: 0, hudTimer: 0, hudDirty: true,
    remoteArrows: new Map(), localDropUpdates: 0, lastSendAt: 0, furnaceSeq: 0,
  };
  let statusEl = null, countEl = null, playersEl = null, roomEl = null, hudEl = null;

  function safeEl(id) { return typeof document !== 'undefined' ? document.getElementById(id) : null; }

  function setStatus(status, label) {
    S.status = status; S.statusLabel = label || S.statusLabel;
    S.hudDirty = true;
    renderHud();
  }

  function makeRow(name, color, suffix, distance) {
    const row = document.createElement('div');
    row.className = 'mp-player';
    const sw = document.createElement('span'); sw.className = 'mp-swatch'; sw.style.background = color || '#aaa';
    const nm = document.createElement('span'); nm.className = 'mp-name'; nm.textContent = name || 'Player';
    row.appendChild(sw); row.appendChild(nm);
    if (suffix) { const tag = document.createElement('span'); tag.className = 'mp-you'; tag.textContent = suffix; row.appendChild(tag); }
    if (Number.isFinite(distance)) {
      const ds = document.createElement('span'); ds.className = 'mp-distance';
      ds.textContent = distance >= 1000 ? (distance / 1000).toFixed(1) + ' km' : Math.round(distance) + ' m';
      row.appendChild(ds);
    }
    return row;
  }

  function renderHud() {
    S.hudDirty = false; S.hudTimer = 0.25;
    if (!hudEl) {
      hudEl = safeEl('multiplayer-hud'); statusEl = safeEl('mp-status-text');
      countEl = safeEl('mp-count'); playersEl = safeEl('mp-players'); roomEl = safeEl('mp-room-label');
    }
    if (!hudEl) return;
    const online = !!S.online && client.online;
    const label = online ? 'Online' : (client.status === 'connecting' ? 'Connecting…' : 'Offline · solo');
    hudEl.dataset.status = online ? 'online' : client.status;
    if (statusEl) statusEl.textContent = label;
    const rosterCount = (S.id ? 1 : 0) + S.players.size;
    if (countEl) countEl.textContent = online ? rosterCount + (rosterCount === 1 ? ' explorer' : ' explorers') : '';
    if (roomEl) {
      roomEl.textContent = online ? 'Shared world · ' + S.room : (client.status === 'online' ? 'Joining…' : 'Start Dust with server.js for multiplayer');
    }
    if (!playersEl) return;
    const rows = [];
    if (S.id) rows.push(makeRow(S.name || 'You', S.color, 'you'));
    for (const r of [...S.players.values()].sort((a, b) => (a.name || '').localeCompare(b.name || ''))) {
      let dist = NaN;
      if (r.hasState && r.display) dist = Math.hypot(r.display.x - pos.x, r.display.z - pos.z);
      rows.push(makeRow(r.name, r.color, '', dist));
    }
    playersEl.replaceChildren(...rows);
  }

  function clearRemotePlayers() {
    for (const r of S.players.values()) if (r.avatar) r.avatar.dispose();
    S.players.clear();
    S.hudDirty = true;
  }

  function netVital(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : fallback;
  }

  function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  function addRosterPlayer(p) {
    if (!p || !p.id || p.id === S.id) return null;
    let r = S.players.get(p.id);
    if (!r) {
      const color = p.color || '#4f8fc0';
      const avatar = new BlockyPlayer({ id: p.id, name: p.name || 'Wanderer', color, seed: hashStr(p.id) });
      avatar.root.visible = false;
      scene.add(avatar.root);
      const h = netVital(p.health, 100);
      r = { id: p.id, name: p.name || 'Wanderer', color, avatar, target: null, display: null, hasState: false, lastStateAt: 0,
        health: h, hunger: 100, water: 100, alive: p.alive !== false && h > 0,
        diedAt: Number.isFinite(Number(p.diedAt)) ? Number(p.diedAt) : null, corpseSpawned: false };
      S.players.set(p.id, r);
    } else {
      if (p.name && p.name !== r.name) { r.name = p.name; r.avatar.setName(p.name); }
      if (p.color && p.color !== r.color) { r.color = p.color; r.avatar.root.userData.playerColor = p.color; }
    }
    S.hudDirty = true;
    renderHud();
    return r;
  }

  function removeRosterPlayer(id) {
    const r = S.players.get(id);
    if (!r) return;
    if (r.avatar) r.avatar.dispose();
    S.players.delete(id);
    S.hudDirty = true;
    renderHud();
  }

  function cloneViewState(s) {
    return {
      x: s.x, y: s.y, z: s.z, yaw: s.yaw, headYaw: s.headYaw, pitch: s.pitch,
      moving: !!s.moving, sprinting: !!s.sprinting, onGround: s.onGround !== false, speed: Number(s.speed) || 0,
      tool: s.tool || '', swing: s.swing ? { tool: s.swing.tool, t: s.swing.t } : null,
      bow: s.bow ? { drawing: !!s.bow.drawing, ready: !!s.bow.ready, drawT: Number(s.bow.drawT) || 0 } : null,
      health: s.health, hunger: 100, water: 100, alive: s.alive !== false,
      diedAt: Number.isFinite(Number(s.diedAt)) ? Number(s.diedAt) : null,
    };
  }

  function applyRemotePlayerState(s) {
    if (!s || !s.id || s.id === S.id) return;
    let r = S.players.get(s.id);
    if (!r) r = addRosterPlayer(s);
    if (!r) return;
    if (s.name && s.name !== r.name) { r.name = s.name; r.avatar.setName(s.name); S.hudDirty = true; }
    if (s.color && s.color !== r.color) { r.color = s.color; r.avatar.root.userData.playerColor = s.color; }
    if (!s.ready) return;
    const t = cloneViewState(s);
    const wasAlive = r.alive;
    r.health = netVital(t.health, r.health);
    r.hunger = 100; r.water = 100; r.alive = t.alive !== false && r.health > 0;
    r.diedAt = t.diedAt;
    if (!r.hasState || !r.display) {
      r.display = cloneViewState(s); r.hasState = true; r.avatar.root.visible = true;
    } else if (Math.hypot(t.x - r.display.x, t.z - r.display.z) > 30 || Math.abs(t.y - r.display.y) > 20) {
      // A teleport/warp should arrive promptly rather than sliding for seconds.
      r.display = cloneViewState(s);
    }
    r.target = t;
    r.lastStateAt = performance.now();
    if (r.alive) {
      r.corpseSpawned = false;
      r.avatar.root.visible = true;
    } else {
      // The first dead update hides the standing avatar and freezes its last
      // animated pose into individual ragdoll pieces. Later dead state packets
      // and respawn both leave those already-flying pieces alone.
      if (!r.corpseSpawned) {
        r.avatar.update(0, r.display || r.target || {});
        spawnCorpseFromAvatar(r.avatar, r.id, r.name);
        r.corpseSpawned = true;
      }
      r.avatar.root.visible = false;
    }
  }

  function updateRemotePlayers(dt) {
    const ease = 1 - Math.exp(-dt * 19);
    for (const r of S.players.values()) {
      if (!r.hasState || !r.target || !r.display) continue;
      const d = r.display, t = r.target;
      d.x += (t.x - d.x) * ease; d.y += (t.y - d.y) * ease; d.z += (t.z - d.z) * ease;
      d.yaw += wrapPi(t.yaw - d.yaw) * ease;
      d.headYaw += wrapPi(t.headYaw - d.headYaw) * ease;
      d.pitch += (t.pitch - d.pitch) * ease;
      d.moving = t.moving; d.sprinting = t.sprinting; d.onGround = t.onGround; d.speed = t.speed;
      d.tool = t.tool; d.swing = t.swing; d.bow = t.bow;
      r.avatar.update(dt, d);
    }
  }

  // ---- UID and serialization helpers -----------------------------------
  function ownUid(prefix, n) { return (S.id || 'local') + ':' + prefix + n; }
  function cleanDescriptor(piece) {
    const d = JSON.parse(JSON.stringify(piece.d));
    d.type = piece.type; d.id = piece.id;
    return d;
  }

  function serializeDrop(rec) {
    return {
      uid: rec.netUid, owner: S.id, id: rec.id, count: rec.count,
      pos: rec.mesh.position.toArray(), quat: rec.mesh.quaternion.toArray(),
      sleeping: !!rec.sleeping, stuck: !!rec.stuck, arrow: !!rec.arrow,
      ...(rec.stuckTo ? { stuckTo: rec.stuckTo, embedPos: rec.embedPos, embedQuat: rec.embedQuat } : {}),
      ...(rec.supportPoint ? { supportPoint: rec.supportPoint, supportKind: rec.supportKind } : {}),
      ...(rec.detached ? { detached: true } : {}),
    };
  }

  function cloneStack(s) {
    return s && s.id && Number(s.count) > 0 ? { id: s.id, count: Math.max(0, Number(s.count) || 0) } : null;
  }

  function furnaceStateOf(rec) {
    return {
      on: !!rec.on, fuel: { id: 'wood', count: Number(rec.fuel.count) || 0 },
      ore: [cloneStack(rec.ore[0]), cloneStack(rec.ore[1])],
      output: [cloneStack(rec.output[0]), cloneStack(rec.output[1]), cloneStack(rec.output[2])],
      burnedWood: Number(rec.burnedWood) || 0, burnTime: Number(rec.burnTime) || 0,
      charcoalProgress: Number(rec.charcoalProgress) || 0,
      smeltProgress: {
        metal_ore: Number(rec.smeltProgress.metal_ore) || 0,
        sulfur_ore: Number(rec.smeltProgress.sulfur_ore) || 0,
        high_quality_metal_ore: Number(rec.smeltProgress.high_quality_metal_ore) || 0,
      },
      produced: {
        metal: Number(rec.produced.metal) || 0, high_quality_metal: Number(rec.produced.high_quality_metal) || 0,
        sulfur: Number(rec.produced.sulfur) || 0, charcoal: Number(rec.produced.charcoal) || 0,
      },
      blocked: !!rec.blocked, stopReason: rec.stopReason || null,
    };
  }

  function applyFurnaceState(rec, raw) {
    if (!rec || rec.type !== 'furnace' || !raw) return;
    rec.on = !!raw.on;
    rec.fuel = { id: 'wood', count: Math.max(0, Number(raw.fuel && raw.fuel.count) || 0) };
    rec.ore = [cloneStack(raw.ore && raw.ore[0]), cloneStack(raw.ore && raw.ore[1])];
    rec.output = [cloneStack(raw.output && raw.output[0]), cloneStack(raw.output && raw.output[1]), cloneStack(raw.output && raw.output[2])];
    rec.burnedWood = Number(raw.burnedWood) || 0; rec.burnTime = Number(raw.burnTime) || 0;
    rec.charcoalProgress = Number(raw.charcoalProgress) || 0;
    rec.smeltProgress = {
      metal_ore: Number(raw.smeltProgress && raw.smeltProgress.metal_ore) || 0,
      sulfur_ore: Number(raw.smeltProgress && raw.smeltProgress.sulfur_ore) || 0,
      high_quality_metal_ore: Number(raw.smeltProgress && raw.smeltProgress.high_quality_metal_ore) || 0,
    };
    const p = raw.produced || {};
    rec.produced = { metal: Number(p.metal) || 0, high_quality_metal: Number(p.high_quality_metal) || 0,
      sulfur: Number(p.sulfur) || 0, charcoal: Number(p.charcoal) || 0 };
    rec.blocked = !!raw.blocked; rec.stopReason = raw.stopReason || null;
    updateFurnaceFire(rec.model.parts, rec.on && rec.fuel.count > 0, 0);
    if (furnaceOpenRec === rec) renderFurnaceUI();
  }

  function applyDoorOpen(door, open, instant) {
    open = !!open;
    if (instant) {
      door.open = open; door.openT = open ? 1 : 0;
      door.angle = -DOOR_OPEN_ANGLE * door.openT; door.pivot.rotation.y = door.angle;
      if (open) removeDoorCollider(door); else addDoorCollider(door);
    } else if (!!door.open !== open) {
      door.open = open;
      if (open) removeDoorCollider(door);
      else if (door.openT === 0) addDoorCollider(door);
    }
  }

  function findDeployByNet(uid) { return DEPLOY.placed.find((q) => q.netUid === uid) || null; }

  // ---- Snapshot reset and application ----------------------------------
  function resetDroppedAndArrows() {
    for (const rec of dropped) scene.remove(rec.mesh);
    dropped.length = 0; target = null;
    for (const a of flyingArrows) scene.remove(a.mesh);
    flyingArrows.length = 0;
    clearRemoteArrows();
  }

  function resetTreesBaseline() {
    const up = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), m = new THREE.Matrix4();
    for (const t of trees) {
      if (t.decals) for (const d of t.decals) scene.remove(d.mesh);
      t.decals = []; t.health = CHOP_HITS; t.state = 'alive'; t.fall = null; t.col.r = 0.3 * t.scale;
      if (t.mesh) {
        t.mesh.setMatrixAt(t.inst, t.matrix0); t.canopyMesh.setMatrixAt(t.inst, t.matrix0);
        t.matrix.copy(t.matrix0);
      }
      if (t.bbMesh) {
        t.matrix0.decompose(p, up, s); up.identity(); m.compose(p, up, s); t.bbMesh.setMatrixAt(t.inst, m);
      }
    }
    for (const sp of SPECIES) {
      if (sp.trunkMesh) sp.trunkMesh.instanceMatrix.needsUpdate = true;
      if (sp.canopyMesh) sp.canopyMesh.instanceMatrix.needsUpdate = true;
      if (sp.bbMesh) sp.bbMesh.instanceMatrix.needsUpdate = true;
    }
    fallingTrees.length = 0;
  }

  function resetLogsBaseline() {
    for (const c of logColliders) {
      if (!c || c.tag !== 'log') continue;
      for (const m of c.decals) scene.remove(m);
      c.decals = []; c.health = LOG_HITS; c.alive = true; c.gone = false;
      if (logMesh) logMesh.setMatrixAt(c.idx, c.m);
    }
    if (logMesh) logMesh.instanceMatrix.needsUpdate = true;
    fallingLogs.length = 0;
  }

  function resetResourcesBaseline() {
    for (const n of resourceNodes) {
      n.health = RESOURCE_NODE_HITS; n.hitsTaken = 0; n.alive = true; n.collected = {};
      if (!n.mesh.parent) scene.add(n.mesh);
      if (n.collider && !colliders.includes(n.collider)) addCollider(n.collider);
    }
  }

  function resetDynamicWorld() {
    withRemoteApply(() => {
      while (BUILD.pieces.length) removePiece(BUILD.pieces[BUILD.pieces.length - 1]);
      while (DEPLOY.placed.length) removeDeployable(DEPLOY.placed[DEPLOY.placed.length - 1]);
      resetDroppedAndArrows();
      clearBackpacks();
      clearCorpses();
      resetTreesBaseline();
      resetLogsBaseline();
      resetResourcesBaseline();
      if (drag) { endDragVisuals(); drag = null; }
    });
    BUILD.nextId = 1; DEPLOY.nextId = 1; S.localSeq = 1;
    BUILD.ghostKey = ''; DEPLOY.preview = null; target = null;
  }

  function finishTreeGone(tree) {
    if (!tree || tree.state === 'gone') return;
    for (const d of tree.decals) scene.remove(d.mesh);
    tree.decals.length = 0;
    if (tree.mesh) {
      tree.mesh.setMatrixAt(tree.inst, _zeroM); tree.canopyMesh.setMatrixAt(tree.inst, _zeroM);
      tree.mesh.instanceMatrix.needsUpdate = true; tree.canopyMesh.instanceMatrix.needsUpdate = true;
    }
    if (tree.bbMesh) { tree.bbMesh.setMatrixAt(tree.inst, _zeroM); tree.bbMesh.instanceMatrix.needsUpdate = true; }
    tree.matrix.makeScale(0, 0, 0); tree.state = 'gone'; tree.health = 0; tree.col.r = 0;
    const fi = fallingTrees.indexOf(tree); if (fi >= 0) fallingTrees.splice(fi, 1);
  }

  function finishLogGone(c) {
    if (!c) return;
    if (logMesh) { logMesh.setMatrixAt(c.idx, _zeroM); logMesh.instanceMatrix.needsUpdate = true; }
    for (const m of c.decals) scene.remove(m);
    c.decals.length = 0; c.alive = false; c.gone = true; c.health = 0;
    for (let k = fallingLogs.length - 1; k >= 0; k--) if (fallingLogs[k].c === c) fallingLogs.splice(k, 1);
  }

  function applyRemoteBuildAdd(msg) {
    if (!msg || !msg.uid || msg.owner === S.id) return;
    if (BUILD.pieces.some((p) => p.netUid === msg.uid)) return;
    if (!msg.d || typeof msg.d !== 'object') return;
    let peer = S.peerBuilds.get(msg.owner);
    if (!peer) { peer = new Map(); S.peerBuilds.set(msg.owner, peer); }
    const d = JSON.parse(JSON.stringify(msg.d));
    const localId = BUILD.nextId++;
    peer.set(msg.nid, localId);
    const remap = (v) => (v == null ? v : (peer.has(v) ? peer.get(v) : v));
    d.id = localId; d.type = msg.type || d.type;
    if (d.fid != null) d.fid = remap(d.fid);
    if (d.sup != null) d.sup = remap(d.sup);
    if (d.snapFloor != null) d.snapFloor = remap(d.snapFloor);
    const piece = {
      type: d.type, id: localId, fid: d.fid, yaw: d.yaw, e: d.e, poly: d.poly,
      minY: d.minY, maxY: d.maxY, d, group: new THREE.Group(), meshes: [], colliders: [], floors: [],
    };
    if (d.x != null) { piece.x = d.x; piece.z = d.z; }
    withRemoteApply(() => buildPieceInto(d, piece.group, piece.colliders, piece.floors, false));
    buildGroup.add(piece.group);
    BUILD.pieces.push(piece);
    if ((d.type === 'foundation_sq' || d.type === 'foundation_tri') && BUILD.level === null) BUILD.level = d.top;
    piece.netUid = msg.uid; piece.netNid = msg.nid; piece.netOwner = msg.owner;
  }

  function applyRemoteBuildRemove(uid) {
    const p = BUILD.pieces.find((q) => q.netUid === uid);
    if (!p) return;
    withRemoteApply(() => removePiece(p));
  }

  function applyRemoteDeployAdd(msg, instant) {
    if (!msg || !msg.uid || msg.owner === S.id) return;
    if (findDeployByNet(msg.uid)) return;
    let peerDeploy = S.peerDeploys.get(msg.owner);
    if (!peerDeploy) { peerDeploy = new Map(); S.peerDeploys.set(msg.owner, peerDeploy); }
    const peerBuild = S.peerBuilds.get(msg.owner) || new Map();
    const data = msg.data || {};
    const hostId = peerBuild.has(data.hostNid) ? peerBuild.get(data.hostNid) : null;
    if (hostId == null) return;
    let rec = null;
    withRemoteApply(() => {
      if (msg.type === 'door') {
        rec = placeDoor({ hostId, x: data.x, z: data.z, base: data.base, yaw: data.yaw });
      } else if (msg.type === 'ladder') {
        rec = placeLadder({ hostId, x: data.x, z: data.z, base: data.base, yaw: data.yaw,
          normal: { x: data.nx, z: data.nz }, tangent: { x: data.tx, z: data.tz } });
      } else if (msg.type === 'furnace') {
        rec = placeFurnace({ hostId, supportId: hostId, x: data.x, z: data.z, base: data.base, yaw: data.yaw });
      }
      if (rec) {
        rec.netUid = msg.uid; rec.netNid = msg.nid; rec.netOwner = msg.owner;
        peerDeploy.set(msg.nid, rec.id);
        if (rec.type === 'door') applyDoorOpen(rec, data.open, instant !== false);
        if (rec.type === 'furnace') applyFurnaceState(rec, msg.state);
      }
    });
  }

  function applyRemoteDeployRemove(uid) {
    const rec = findDeployByNet(uid);
    if (!rec) return;
    withRemoteApply(() => removeDeployable(rec));
  }

  // ---- Arrows embedded in players ----------------------------------------
  // A player-hit arrow is owned by the room but visually parented to its
  // victim. Its anchor is stored in the victim's local frame (feet origin,
  // body yaw) so translation and turning carry it along on every client. The
  // shooter captures the anchor at the exact hit frame; the server forwards it
  // with the arrow drop and includes it in snapshots for late joiners.
  const embedUp = new THREE.Vector3(0, 1, 0);
  const embedOffset = new THREE.Vector3();
  const embedWorldPos = new THREE.Vector3();
  const embedLocalPos = new THREE.Vector3();
  const embedYawQ = new THREE.Quaternion();
  const embedLocalQ = new THREE.Quaternion();

  function playerFrame(playerId) {
    if (playerId === S.id) return { position: pos, yaw };
    const r = S.players.get(playerId);
    if (!r || !r.avatar || !r.hasState) return null;
    return { position: r.avatar.root.position, yaw: r.avatar.root.rotation.y };
  }

  function capturePlayerEmbed(playerId, worldPos, worldQuat) {
    const frame = playerFrame(playerId);
    if (!frame) return null;
    embedYawQ.setFromAxisAngle(embedUp, frame.yaw);
    embedOffset.copy(worldPos).sub(frame.position).applyQuaternion(embedYawQ.clone().invert());
    embedLocalQ.copy(embedYawQ).invert().multiply(worldQuat).normalize();
    return { pos: embedOffset.toArray(), quat: embedLocalQ.toArray() };
  }

  // Runs after updateRemotePlayers so a remote victim's root is already at
  // this frame's interpolated position/yaw. Works identically for the locally
  // owned arrow (shooter), the victim's remote drop and observers' drops.
  function updateEmbeddedDrops() {
    for (const rec of dropped) {
      if (!rec.stuckTo || !Array.isArray(rec.embedPos) || !Array.isArray(rec.embedQuat)) continue;
      const frame = playerFrame(rec.stuckTo);
      if (!frame) continue;
      embedYawQ.setFromAxisAngle(embedUp, frame.yaw);
      embedLocalPos.fromArray(rec.embedPos);
      embedWorldPos.copy(embedLocalPos).applyQuaternion(embedYawQ).add(frame.position);
      embedLocalQ.fromArray(rec.embedQuat).normalize();
      rec.mesh.position.copy(embedWorldPos);
      rec.mesh.quaternion.copy(embedYawQ).multiply(embedLocalQ);
    }
  }

  // Server hit replies own the whole outcome: remove any still-flying copy
  // (local or remote), replace/adopt the shared arrow drop under the same
  // network uid, and store the server-computed victim-local anchor.
  function adoptServerArrowDrop(msg) {
    const rm = msg && msg.rec;
    if (!rm || !rm.uid || !Array.isArray(rm.embedPos) || !Array.isArray(rm.embedQuat)) return;
    for (let i = flyingArrows.length - 1; i >= 0; i--) {
      if (flyingArrows[i].netUid !== msg.uid) continue;
      scene.remove(flyingArrows[i].mesh);
      flyingArrows.splice(i, 1);
    }
    removeRemoteArrow(msg.uid);
    const isRemote = rm.owner !== S.id;
    let rec = dropped.find((d) => d.netUid === rm.uid);
    if (!rec) {
      const mesh = buildItemMesh('arrow');
      if (!mesh) return;
      mesh.position.fromArray(rm.pos || [0, 0, 0]);
      mesh.quaternion.fromArray(rm.quat || [0, 0, 0, 1]);
      scene.add(mesh);
      rec = { id: 'arrow', count: 1, mesh, vel: new THREE.Vector3(), remote: isRemote, netUid: rm.uid };
      dropped.push(rec);
    }
    rec.id = 'arrow'; rec.count = 1; rec.remote = isRemote; rec.netUid = rm.uid; rec.netOwner = rm.owner;
    rec.sleeping = true; rec.stuck = true; rec.arrow = true; rec.playerHit = true;
    rec.stuckTo = String(rm.stuckTo || '');
    rec.embedPos = rm.embedPos.map(Number); rec.embedQuat = rm.embedQuat.map(Number);
    rec.vel.set(0, 0, 0);
    rec.netPos = new THREE.Vector3().fromArray(rm.pos || [0, 0, 0]);
    rec.netQuat = new THREE.Quaternion().fromArray(rm.quat || [0, 0, 0, 1]);
    if (rec.remote) { rec.mesh.position.copy(rec.netPos); rec.mesh.quaternion.copy(rec.netQuat); }
    updateEmbeddedDrops();
  }

  function addRemoteDrop(recMsg) {
    if (!recMsg || !recMsg.uid) return null;
    if (dropped.some((d) => d.netUid === recMsg.uid)) return null;
    if (recMsg.owner === S.id) return null;
    const mesh = buildItemMesh(recMsg.id);
    if (!mesh) return null;
    mesh.position.fromArray(recMsg.pos || [0, 0, 0]);
    mesh.quaternion.fromArray(recMsg.quat || [0, 0, 0, 1]);
    scene.add(mesh);
    const rec = {
      id: recMsg.id, count: recMsg.count, mesh, vel: new THREE.Vector3(),
      sleeping: !!recMsg.sleeping, remote: true, netUid: recMsg.uid, netOwner: recMsg.owner,
      stuck: !!recMsg.stuck, arrow: !!recMsg.arrow,
      netPos: new THREE.Vector3().fromArray(recMsg.pos || [0, 0, 0]),
      netQuat: new THREE.Quaternion().fromArray(recMsg.quat || [0, 0, 0, 1]),
    };
    if (recMsg.stuckTo && Array.isArray(recMsg.embedPos) && recMsg.embedPos.length === 3 && Array.isArray(recMsg.embedQuat) && recMsg.embedQuat.length === 4) {
      rec.stuckTo = String(recMsg.stuckTo);
      rec.embedPos = recMsg.embedPos.map(Number);
      rec.embedQuat = recMsg.embedQuat.map(Number);
    }
    if (rec.arrow && Array.isArray(recMsg.supportPoint) && recMsg.supportPoint.length === 3) {
      rec.supportPoint = recMsg.supportPoint.map(Number);
      rec.supportKind = recMsg.supportKind || 'terrain';
      const host = rec.supportKind === 'terrain' ? null : classifyArrowSupport(rec.supportPoint[0], rec.supportPoint[1], rec.supportPoint[2]);
      if (host) rec.supportRef = host.ref;
    }
    if (rec.arrow && recMsg.detached) {
      rec.detached = true; rec.stuck = false; rec.sleeping = !!recMsg.sleeping;
    }
    dropped.push(rec);
    return rec;
  }

  function applyDropUpdate(msg) {
    if (!msg || msg.by === S.id) return;
    const rec = dropped.find((d) => d.netUid === msg.uid);
    if (!rec || !rec.remote) return;
    if (msg.detached && rec.arrow && !rec.detached) detachArrow(rec, 'owner-detached');
    rec.netPos.fromArray(msg.pos); rec.netQuat.fromArray(msg.quat); rec.sleeping = !!msg.sleeping;
  }

  function applyDropRemove(uid) {
    for (let i = dropped.length - 1; i >= 0; i--) {
      const rec = dropped[i];
      if (rec.netUid !== uid) continue;
      scene.remove(rec.mesh);
      if (target === rec) target = null;
      dropped.splice(i, 1);
      return;
    }
  }

  function updateRemoteDrops(dt) {
    const ease = 1 - Math.exp(-dt * 24);
    for (const rec of dropped) {
      if (!rec.remote) continue;
      if (rec.stuckTo) continue; // driven by the victim's frame in updateEmbeddedDrops
      if (rec.detached && !isPlayerPresent(rec.netOwner)) continue; // ownerless fallback: local gravity simulation
      rec.mesh.position.lerp(rec.netPos, ease);
      rec.mesh.quaternion.slerp(rec.netQuat, ease);
      if (rec.sleeping && rec.mesh.position.distanceToSquared(rec.netPos) < 1e-6) {
        rec.mesh.position.copy(rec.netPos); rec.mesh.quaternion.copy(rec.netQuat);
      }
    }
  }

  function updateRemoteArrowMesh(ra) {
    ra.mesh.position.copy(ra.tip).addScaledVector(ra.dir, -ARROW_LEN * 0.5);
    ra.mesh.quaternion.setFromUnitVectors(_arrowZ, ra.dir);
  }

  function clearRemoteArrows() {
    for (const ra of S.remoteArrows.values()) scene.remove(ra.mesh);
    S.remoteArrows.clear();
  }

  function removeRemoteArrow(uid) {
    const ra = S.remoteArrows.get(uid);
    if (!ra) return;
    scene.remove(ra.mesh);
    S.remoteArrows.delete(uid);
  }

  function addRemoteArrow(a) {
    if (!a || !a.uid || a.owner === S.id || S.remoteArrows.has(a.uid)) return;
    const mesh = buildArrowMesh(1);
    mesh.userData.isArrowProjectile = true;
    scene.add(mesh);
    const dir = new THREE.Vector3().fromArray(a.dir || [0, 0, -1]);
    if (dir.lengthSq() < 0.25) dir.set(0, 0, -1);
    dir.normalize();
    const ra = {
      uid: a.uid, dropUid: a.dropUid, owner: a.owner, mesh,
      tip: new THREE.Vector3().fromArray(a.tip || [0, 0, 0]),
      vel: new THREE.Vector3().fromArray(a.vel || [0, 0, 0]), dir, age: Math.max(0, Number(a.age) || 0),
    };
    updateRemoteArrowMesh(ra);
    S.remoteArrows.set(ra.uid, ra);
  }

  function updateRemoteArrowsNetwork(msg) {
    const ra = S.remoteArrows.get(msg.uid);
    if (!ra) return;
    if (msg.tip) ra.tip.fromArray(msg.tip);
    if (msg.vel) ra.vel.fromArray(msg.vel);
    if (msg.dir) {
      ra.dir.fromArray(msg.dir);
      if (ra.dir.lengthSq() < 0.25) ra.dir.set(0, 0, -1);
      ra.dir.normalize();
    }
    if (Number.isFinite(msg.age)) ra.age = msg.age;
    updateRemoteArrowMesh(ra);
  }

  function updateRemoteArrows(dt) {
    for (const ra of S.remoteArrows.values()) {
      ra.age += dt;
      ra.vel.y -= ARROW_GRAVITY * dt;
      ra.tip.addScaledVector(ra.vel, dt);
      if (ra.vel.lengthSq() > 1) ra.dir.copy(ra.vel).normalize();
      updateRemoteArrowMesh(ra);
      if (ra.age > ARROW_MAX_AGE + 5) removeRemoteArrow(ra.uid);
    }
  }

  function applyTreeHit(msg) {
    const tree = trees[msg.i];
    if (!tree) return;
    const wasAlive = tree.state === 'alive';
    if (msg.by !== S.id && wasAlive && msg.hit) {
      const hit = {
        object: tree.mesh, instanceId: tree.inst,
        point: new THREE.Vector3().fromArray(msg.hit.point),
        face: { normal: new THREE.Vector3().fromArray(msg.hit.normal) },
      };
      addChopDecal(tree, hit);
      const p = new THREE.Vector3().fromArray(msg.hit.point);
      const ray = new THREE.Vector3().fromArray(msg.hit.ray);
      spawnToolSparks(p, ray.clone().negate(), 'axe', 'tree', 15);
    }
    tree.health = Math.max(0, Number(msg.health) || 0);
    if (msg.fell || tree.health <= 0) {
      if (tree.state === 'alive') {
        const fd = msg.fallDir || [1, 0];
        startFell(tree, { x: fd[0], z: fd[1] });
      }
    }
  }

  function applyLogHit(msg) {
    const c = logColliders[msg.i];
    if (!c || c.tag !== 'log') return;
    const wasAlive = !!c.alive && c.health > 0;
    if (msg.by !== S.id && wasAlive && msg.hit) {
      const hit = {
        object: logMesh, instanceId: c.idx,
        point: new THREE.Vector3().fromArray(msg.hit.point),
        face: { normal: new THREE.Vector3().fromArray(msg.hit.normal) },
      };
      addLogDecal(c, hit);
      const p = new THREE.Vector3().fromArray(msg.hit.point);
      const ray = new THREE.Vector3().fromArray(msg.hit.ray);
      spawnToolSparks(p, ray.clone().negate(), 'axe', 'log', 15);
    }
    c.health = Math.max(0, Number(msg.health) || 0);
    if (!msg.alive && c.alive) startLogDecay(c);
  }

  function applyResourceHit(msg) {
    const node = resourceNodes.find((n) => n.id === msg.id);
    if (!node) return;
    const wasAlive = node.alive;
    if (msg.by !== S.id && wasAlive && msg.hit) {
      const p = new THREE.Vector3().fromArray(msg.hit.point);
      const ray = new THREE.Vector3().fromArray(msg.hit.ray);
      const count = node.type === 'metal' ? 18 : node.type === HIGH_QUALITY_RESOURCE_KIND ? 22 : 14;
      spawnToolSparks(p, ray.clone().negate(), 'pickaxe', node.type, count);
    }
    node.health = Math.max(0, Number(msg.health) || 0);
    node.hitsTaken = Math.max(0, Number(msg.hitsTaken) || 0);
    if (!msg.alive && wasAlive) {
      node.alive = false;
      scene.remove(node.mesh);
      if (node.collider) removeCollider(node.collider);
    }
  }

  function applyWelcome(msg) {
    S.id = msg.id; S.name = msg.name; S.color = msg.color; S.room = msg.room;
    S.online = true; S.everWelcomed = true; S.hudDirty = true;
    resetChatHistory(msg.chat || []);
    S.localSeq = 1; S.peerBuilds.clear(); S.peerDeploys.clear(); clearRemotePlayers();
    resetDynamicWorld();
    timeOfDay = ((Number(msg.clock && msg.clock.timeOfDay) || 0) % 1 + 1) % 1;
    for (const p of msg.players || []) {
      if (p.id === S.id) continue;
      addRosterPlayer(p);
      if (p.ready) applyRemotePlayerState(p);
    }
    const snap = msg.snapshot || {};
    withRemoteApply(() => {
      for (const t of snap.trees || []) {
        const tree = trees[t.i]; if (!tree) continue;
        tree.health = Number(t.health) || 0;
        if (t.state === 'gone') finishTreeGone(tree);
        else if (t.state === 'falling') startFell(tree, { x: (t.fallDir || [1, 0])[0], z: (t.fallDir || [1, 0])[1] });
      }
      for (const l of snap.logs || []) {
        const c = logColliders[l.i]; if (!c || c.tag !== 'log') continue;
        c.health = Number(l.health) || 0;
        if (l.gone) finishLogGone(c);
        else if (!l.alive) { c.health = 0; if (c.alive) startLogDecay(c); }
      }
      for (const r of snap.resources || []) {
        const node = resourceNodes.find((n) => n.id === r.id); if (!node) continue;
        node.health = Number(r.health) || 0; node.hitsTaken = Number(r.hitsTaken) || 0;
        if (!r.alive) { node.alive = false; scene.remove(node.mesh); if (node.collider) removeCollider(node.collider); }
      }
      for (const b of snap.builds || []) applyRemoteBuildAdd(b);
      for (const d of snap.deployables || []) applyRemoteDeployAdd(d, true);
      for (const d of snap.drops || []) addRemoteDrop(d);
      for (const a of snap.arrows || []) addRemoteArrow(a);
      for (const b of snap.backpacks || []) upsertBackpack(b);
    });
    S.stateTimer = 0; S.hudTimer = 0;
    renderHud();
  }

  // The room detects an arrow/player contact, computes the zone and damage,
  // and broadcasts this single authoritative result. Every client adopts the
  // same embedded-arrow record. The shooter records the hit/blood here (there
  // is no client prediction to reconcile); observers paint the same splatter;
  // only the victim lowers local health/HUD, and gets no self-splatter.
  function applyPlayerHit(msg) {
    if (!msg || !msg.target) return;
    const targetId = String(msg.target);
    const newHealth = netVital(msg.health, 0);
    const zone = msg.zone === 'headshot' ? 'headshot' : 'body';
    const point = Array.isArray(msg.point) && msg.point.length === 3 && msg.point.every(Number.isFinite)
      ? new THREE.Vector3(Number(msg.point[0]), Number(msg.point[1]), Number(msg.point[2])) : null;
    let incoming = Array.isArray(msg.dir) && msg.dir.length === 3 && msg.dir.every(Number.isFinite)
      ? new THREE.Vector3(Number(msg.dir[0]), Number(msg.dir[1]), Number(msg.dir[2])) : null;
    if (incoming && incoming.lengthSq() < 1e-12) incoming = null;
    if (msg.rec) adoptServerArrowDrop(msg);
    if (targetId === S.id) {
      const delta = health - newHealth;
      if (delta > 0) damagePlayer(delta, zone === 'headshot' ? 'headshot' : 'arrow');
      return;
    }
    const r = S.players.get(targetId);
    if (r) {
      const wasAlive = r.alive;
      r.health = newHealth; r.alive = msg.alive !== false && newHealth > 0;
      if (!r.alive) r.diedAt = Number(msg.diedAt) || Date.now();
      if (wasAlive && !r.alive && !r.corpseSpawned) {
        // Arrow death is known immediately from the authoritative hit packet;
        // hide the avatar now rather than waiting for the next state echo.
        r.avatar.update(0, r.display || r.target || {});
        spawnCorpseFromAvatar(r.avatar, r.id, r.name);
        r.corpseSpawned = true;
        r.avatar.root.visible = false;
      }
    }
    if (msg.attacker === S.id) {
      ARROW_HIT_STATS.hits++;
      if (zone === 'headshot') ARROW_HIT_STATS.headshotHits++; else ARROW_HIT_STATS.bodyHits++;
      ARROW_HIT_STATS.lastTarget = targetId;
      ARROW_HIT_STATS.lastTargetName = r ? r.name : null;
      ARROW_HIT_STATS.lastZone = zone;
      ARROW_HIT_STATS.lastDamage = Number(msg.damage) || (zone === 'headshot' ? ARROW_DAMAGE_HEADSHOT : ARROW_DAMAGE_BODY);
      ARROW_HIT_STATS.lastPoint = Array.isArray(msg.point) ? msg.point.map((n) => +Number(n).toFixed(3)) : null;
      ARROW_HIT_STATS.lastUid = msg.uid || null;
      ARROW_HIT_STATS.lastMesh = zone === 'headshot' ? 'server-head' : 'server-body';
      if (point) spawnBloodSplatter(point, incoming, zone, targetId);
      ARROW_HIT_STATS.confirmedHits++;
      ARROW_HIT_STATS.lastServerHealth = newHealth;
      return;
    }
    if (point) spawnBloodSplatter(point, incoming, zone, targetId);
  }

  function handleMessage(msg) {
    switch (msg.t) {
      case 'welcome': applyWelcome(msg); break;
      case 'player:join':
        if (msg.player && msg.player.id !== S.id) {
          addRosterPlayer(msg.player);
          if (msg.player.ready) applyRemotePlayerState(msg.player);
        }
        break;
      case 'player:state': applyRemotePlayerState(msg.state); break;
      case 'player:hit': applyPlayerHit(msg); break;
      case 'player:leave': removeRosterPlayer(msg.id); break;
      case 'clock':
        if (Number.isFinite(msg.timeOfDay)) timeOfDay = ((msg.timeOfDay % 1) + 1) % 1;
        break;
      case 'chat': addChatMessage(msg); break;
      case 'tree:hit': applyTreeHit(msg); break;
      case 'tree:gone': finishTreeGone(trees[msg.i]); break;
      case 'log:hit': applyLogHit(msg); break;
      case 'log:gone': finishLogGone(logColliders[msg.i]); break;
      case 'resource:hit': applyResourceHit(msg); break;
      case 'build:add': applyRemoteBuildAdd(msg); break;
      case 'build:remove': applyRemoteBuildRemove(msg.uid); break;
      case 'deploy:add': applyRemoteDeployAdd(msg, false); break;
      case 'deploy:remove': applyRemoteDeployRemove(msg.uid); break;
      case 'door:set': {
        if (msg.by === S.id) break;
        const rec = findDeployByNet(msg.uid);
        if (rec && rec.type === 'door') applyDoorOpen(rec, msg.open, false);
        break;
      }
      case 'furnace:set': {
        // Our own edits are already applied locally; ignore their echo so a
        // burst of synchronous edits cannot be rolled back by an older reply.
        if (msg.by === S.id) break;
        const rec = findDeployByNet(msg.uid);
        if (rec && rec.type === 'furnace') applyFurnaceState(rec, msg.state);
        break;
      }
      case 'furnace:update': {
        const rec = findDeployByNet(msg.uid);
        if (!rec || rec.type !== 'furnace') break;
        // Ignore ticks generated from an older edit of ours. A newer set from
        // another player (appliedBy !== S.id) is always authoritative here.
        if (msg.appliedBy === S.id && Number(msg.appliedSeq || 0) < (rec.localEditSeq || 0)) break;
        applyFurnaceState(rec, msg.state);
        break;
      }
      case 'drop:add': addRemoteDrop(msg.rec); break;
      case 'drop:update': applyDropUpdate(msg); break;
      case 'drop:remove': applyDropRemove(msg.uid); break;
      case 'arrow:launch': addRemoteArrow(msg.arrow); break;
      case 'arrow:update': updateRemoteArrowsNetwork(msg); break;
      case 'arrow:stick': removeRemoteArrow(msg.uid); addRemoteDrop(msg.rec); break;
      case 'arrow:cancel': removeRemoteArrow(msg.uid); break;
      case 'backpack:add': upsertBackpack(msg.rec); break;
      case 'backpack:set': {
        const bp = backpacks.find((b) => b.uid === msg.uid);
        if (bp) { bp.items = normalizeBackpackItems(msg.items); if (backpackOpenRec === bp) renderBackpackUI(); }
        break;
      }
      case 'backpack:remove': removeBackpack(msg.uid); break;
      default: break;
    }
  }

  function onDisconnect() {
    S.online = false; S.hudDirty = true;
    clearRemotePlayers();
    clearRemoteArrows();
    renderHud();
  }

  const client = new MultiplayerClient({
    onMessage: (msg) => { try { handleMessage(msg); } catch (e) { console.warn('[multiplayer] message', msg && msg.t, e && e.message); } },
    onStatus: (status, label) => setStatus(status, label),
    onDisconnect,
  });

  // ---- Publish methods used by hooks elsewhere in main.js --------------
  function publishBuildAdd(piece) {
    if (!client.online) return;
    const uid = ownUid('b', piece.id);
    piece.netUid = uid; piece.netNid = piece.id; piece.netOwner = S.id;
    client.op('build:add', { nid: piece.id, d: cleanDescriptor(piece) });
  }
  function publishBuildRemove(piece) {
    if (!client.online) return;
    client.op('build:remove', { uid: piece.netUid || ownUid('b', piece.id) });
  }
  function publishDeployAdd(rec) {
    if (!client.online) return;
    const uid = ownUid('e', rec.id);
    rec.netUid = uid; rec.netNid = rec.id; rec.netOwner = S.id;
    let data;
    if (rec.type === 'door') data = { hostNid: rec.hostId, x: rec.x, z: rec.z, base: rec.base, yaw: rec.yaw, open: !!rec.open };
    else if (rec.type === 'ladder') data = { hostNid: rec.hostId, x: rec.x, z: rec.z, base: rec.base, yaw: rec.yaw,
      nx: rec.normal.x, nz: rec.normal.z, tx: rec.tangent.x, tz: rec.tangent.z };
    else data = { hostNid: rec.hostId, x: rec.x, z: rec.z, base: rec.base, top: rec.top, yaw: rec.yaw, supportType: rec.supportType };
    client.op('deploy:add', { nid: rec.id, type: rec.type, data,
      ...(rec.type === 'furnace' ? { state: furnaceStateOf(rec) } : {}) });
  }
  function publishDeployRemove(rec) {
    if (!client.online) return;
    client.op('deploy:remove', { uid: rec.netUid || ownUid('e', rec.id) });
  }
  function publishDoor(door) {
    if (!client.online || !door || door.type !== 'door') return;
    client.op('door:set', { uid: door.netUid || ownUid('e', door.id), open: !!door.open });
  }
  function publishFurnace(rec) {
    if (!client.online || !rec || rec.type !== 'furnace') return;
    rec.localEditSeq = ++S.furnaceSeq;
    client.op('furnace:set', { uid: rec.netUid || ownUid('e', rec.id), state: furnaceStateOf(rec), seq: rec.localEditSeq });
  }
  function publishDropAdd(rec) {
    if (!client.online || rec.remote) return;
    if (!rec.netUid) rec.netUid = ownUid('d', S.localSeq++);
    rec.netOwner = S.id;
    const msg = serializeDrop(rec);
    delete msg.owner;
    client.op('drop:add', msg);
    rec.lastNetSend = performance.now();
  }
  function publishDropUpdate(rec, force) {
    if (!client.online || !rec || rec.remote || !rec.netUid) return;
    client.op('drop:update', { uid: rec.netUid, pos: rec.mesh.position.toArray(),
      quat: rec.mesh.quaternion.toArray(), sleeping: !!rec.sleeping, detached: !!rec.detached });
    rec.lastNetSend = performance.now(); S.localDropUpdates++;
  }
  function publishDropRemove(rec) {
    if (!client.online || !rec || !rec.netUid) return;
    client.op('drop:remove', { uid: rec.netUid });
  }
  function sendArrowUpdate(a) {
    client.op('arrow:update', { uid: a.netUid, tip: a.tip.toArray(), vel: a.vel.toArray(), dir: a.dir.toArray(), age: a.age });
    a.lastNetSend = performance.now();
  }
  function publishArrowLaunch(a) {
    if (!client.online) return;
    const seq = S.localSeq++;
    a.netUid = ownUid('a', seq); a.netDropUid = ownUid('d', seq);
    client.op('arrow:launch', { uid: a.netUid, dropUid: a.netDropUid,
      tip: a.tip.toArray(), vel: a.vel.toArray(), dir: a.dir.toArray() });
    a.lastNetSend = performance.now();
  }
  function publishArrowStick(a, rec) {
    if (!client.online) return;
    if (a.netDropUid) rec.netUid = a.netDropUid;
    client.op('arrow:stick', { uid: a.netUid, dropUid: a.netDropUid, rec: serializeDrop(rec) });
  }
  function publishArrowCancel(a) {
    if (!client.online || !a.netUid) return;
    client.op('arrow:cancel', { uid: a.netUid });
  }
  function publishPlayerHit(hit) {
    if (!client.online || !hit || !hit.target || !hit.uid) return false;
    const point = Array.isArray(hit.point) && hit.point.length === 3 ? hit.point.map(Number) : null;
    const dir = Array.isArray(hit.dir) && hit.dir.length === 3 ? hit.dir.map(Number) : null;
    if (!point || !dir || !point.every(Number.isFinite) || !dir.every(Number.isFinite)) return false;
    return client.op('player:hit', {
      target: String(hit.target), zone: hit.zone === 'headshot' ? 'headshot' : 'body',
      uid: String(hit.uid), point, dir,
    });
  }
  function notifyRespawn() {
    if (!client.online) return false;
    return client.op('player:respawn', {});
  }
  function publishDeath(items) {
    if (!client.online) return false;
    const packed = Array.isArray(items) ? items.map((s) => s && s.id && s.count > 0 ? { id: s.id, count: s.count } : null) : [];
    return client.op('player:death', { items: packed });
  }
  function publishBackpackSet(uid, items) {
    if (!client.online || !uid) return false;
    const packed = Array.isArray(items) ? items.map((s) => s && s.id && s.count > 0 ? { id: s.id, count: s.count } : null) : [];
    return client.op('backpack:set', { uid: String(uid), items: packed });
  }
  function playerCanCarryArrow(playerId) {
    if (playerId === S.id) return !playerDead && health > 0;
    const r = S.players.get(playerId);
    return !!(r && r.hasState && r.alive && r.health > 0);
  }
  function isPlayerPresent(playerId) {
    if (playerId === S.id) return true;
    return !!(client.online && S.players.has(playerId));
  }
  function hitPointPayload(point, normal, ray) {
    return {
      point: point ? [point.x, point.y, point.z] : [0, 0, 0],
      normal: normal ? [normal.x, normal.y, normal.z] : [0, 1, 0],
      ray: ray ? [ray.x, ray.y, ray.z] : [0, 0, -1],
    };
  }
  function publishTreeHit(tree, point, normal, ray) {
    if (!client.online) return;
    client.op('tree:hit', { i: tree.netIndex, hit: hitPointPayload(point, normal, ray),
      fallDir: [tree.fallDir.x, tree.fallDir.z] });
  }
  function publishLogHit(c, point, normal, ray) {
    if (!client.online) return;
    client.op('log:hit', { i: c.netIndex, hit: hitPointPayload(point, normal, ray) });
  }
  function publishResourceHit(node, point, ray) {
    if (!client.online) return;
    client.op('resource:hit', { id: node.id, hit: hitPointPayload(point, null, ray) });
  }
  function publishTreeGone(tree) {
    if (!client.online || !tree || tree.netIndex == null) return;
    client.op('tree:gone', { i: tree.netIndex });
  }
  function publishLogGone(c) {
    if (!client.online || !c || c.netIndex == null) return;
    client.op('log:gone', { i: c.netIndex });
  }
  function setClock(t) { if (client.online) client.op('clock:set', { timeOfDay: t }); }
  function sendChat(text) {
    if (!client.online) return false;
    return client.op('chat:send', { text: String(text == null ? '' : text).slice(0, CHAT_CLIENT_MAX) });
  }

  function sendPlayerStateNow() {
    if (!client.online) return;
    const speed = Math.hypot(vel.x, vel.z);
    client.op('player:state', { state: {
      x: pos.x, y: pos.y, z: pos.z, yaw, headYaw, pitch,
      moving: speed > 0.15, sprinting: !!playerSprinting, onGround, speed: +speed.toFixed(3),
      tool: vmId || '', swing: swingT >= 0 && swingTool ? { tool: swingTool, t: +THREE.MathUtils.clamp(swingT, 0, 1).toFixed(3) } : null,
      bow: vmId === 'bow' ? { drawing: !!BOW.drawing, ready: !!BOW.ready, drawT: +BOW.drawT.toFixed(3) } : null,
      health: Math.round(health * 10) / 10, hunger: Math.round(hunger * 10) / 10, water: Math.round(waterLevel * 10) / 10,
      alive: !playerDead,
    } });
    S.lastSendAt = performance.now();
  }

  function update(dt) {
    // Player transform + pose stream (20 Hz).
    if (client.online) {
      S.stateTimer -= dt;
      if (S.stateTimer <= 0) {
        S.stateTimer = 0.05;
        sendPlayerStateNow();
      }
      const now = performance.now();
      for (const rec of dropped) {
        if (rec.remote || rec.sleeping || !rec.netUid) continue;
        if (now - (rec.lastNetSend || 0) >= 50) publishDropUpdate(rec, false);
      }
      // Do not stream projectile transforms: the room simulates flight,
      // broadcasts arrow:update and decides every player hit itself.
    }
    updateRemoteDrops(dt);
    updateRemotePlayers(dt);
    updateEmbeddedDrops();
    updateRemoteArrows(dt);
    S.hudTimer -= dt;
    if (S.hudDirty || S.hudTimer <= 0) renderHud();
  }

  return {
    start() { client.start(); },
    get online() { return client.online; },
    get id() { return S.id; },
    get name() { return S.name; },
    get color() { return S.color; },
    get room() { return S.room; },
    get status() { return client.status; },
    get playerCount() { return (client.online ? 1 : 0) + S.players.size; },
    get remotePlayers() {
      return [...S.players.values()].map((r) => ({
        id: r.id, name: r.name, color: r.color, ready: r.hasState,
        x: r.display ? r.display.x : 0, y: r.display ? r.display.y : 0, z: r.display ? r.display.z : 0,
        yaw: r.display ? r.display.yaw : 0, model: r.avatar.root, animation: r.avatar.root.userData.animation,
        target: r.target, health: r.health, hunger: r.hunger, water: r.water, alive: r.alive,
        diedAt: r.diedAt, corpseSpawned: r.corpseSpawned, avatarVisible: r.avatar.root.visible,
      }));
    },
    get remoteArrows() { return [...S.remoteArrows.values()]; },
    get stats() { return { localDropUpdates: S.localDropUpdates, lastSendAt: S.lastSendAt, status: client.status }; },
    get chat() { return { open: chatOpen, messages: chatMessages.map((m) => ({ ...m })), input: chatInputEl ? chatInputEl.value : '' }; },
    client,
    update,
    syncNow: sendPlayerStateNow,
    publishPlayerHit, notifyRespawn, publishDeath, publishBackpackSet,
    playerCanCarryArrow, isPlayerPresent, capturePlayerEmbed,
    publishBuildAdd, publishBuildRemove, publishDeployAdd, publishDeployRemove, publishDoor, publishFurnace,
    publishDropAdd, publishDropUpdate, publishDropRemove,
    publishArrowLaunch, publishArrowStick, publishArrowCancel,
    hitTree: publishTreeHit, hitLog: publishLogHit, hitResource: publishResourceHit, setClock,
    treeGone: publishTreeGone, logGone: publishLogGone,
    sendChat, openChat, closeChat, sendChatMessage,
  };
}

MP = createGameMultiplayer();
MP.start();

// Debug hook for browser console inspection.
window.__island = { scene, camera, renderer, terrain, water, sampleTerrain, groundAt, playerGroundAt, cabin, floorRegions, addItem, items: ITEMS, itemModels: ITEM_MODELS, player: { pos, vel }, keys, get walkSpeed() { return WALK_SPEED; }, get runSpeed() { return RUN_SPEED; }, get airMove() { return AIR_MOVE; }, get airControl() { return AIR_CONTROL; }, get jumpVelocity() { return JUMP_VELOCITY; }, get jumpHeight() { return JUMP_HEIGHT; }, get wallTopMargin() { return WALL_TOP_MARGIN; }, setYaw: (v) => { yaw = v; headYaw = v; }, setPitch: (v) => { pitch = v; }, get yaw() { return yaw; }, get headYaw() { return headYaw; }, get altHeld() { return altHeld; }, get optionsOpen() { return optionsOpen; }, get started() { return started; }, warp: (x, z) => { pos.set(x, groundAt(x, z), z); vel.set(0, 0, 0); onGround = true; }, tick: updatePlayer, get onGround() { return onGround; }, get landPause() { return landPause; }, colliderCount: colliders.length, colliders, treeCount, trees, CHOP_HITS, TREE_WOOD_PER_HIT, RESOURCE_NODE_HITS, resourceNodes, resourceTypes: RESOURCE_TYPES, get sparkStats() { return { ...SPARK_STATS, active: sparks.length }; }, get swingState() { const pose = swingT >= 0 && swingTool && SWING_ANIM[swingTool] ? swingPose(swingTool, THREE.MathUtils.clamp(swingT, 0, 1)) : null; return { t: swingT, tool: swingTool, cooldown: swingCooldown, primaryHeld, pose }; }, swing: startSwing, pickaxeHit, chopHit, get swingCfg() { return { axe: { ...SWING_CFG.axe }, pickaxe: { ...SWING_CFG.pickaxe } }; }, swingPoseAt: (tool, u) => swingPose(tool, u), get swingAnimKeys() { return SWING_ANIM; }, get swinging() { return swingT >= 0; }, get vm() { return vmId; }, get vmGroup() { return vmGroup; }, get vmBowRest() { return { p: VM_BOW_REST.p.slice(), r: VM_BOW_REST.r.slice() }; }, get vmBowAim() { return { p: VM_BOW_AIM.p.slice(), r: VM_BOW_AIM.r.slice() }; }, get vmSway() { return { phase: VM_SWAY.phase, blend: VM_SWAY.blend, sprintMix: VM_SWAY.sprintMix, rate: VM_SWAY.rate, offset: { ...VM_SWAY.offset } }; }, get sprintingNow() { return playerSprinting; }, get bow() { return { drawTime: BOW.drawTime, chambered: BOW.chambered, magazineSize: BOW.magazineSize, drawing: BOW.drawing, drawT: BOW.drawT, drawProgress: BOW.drawing ? BOW.drawT / BOW.drawTime : 0, ready: BOW.ready, rmbHeld: BOW.rmbHeld, shots: BOW.shots, ammo: countArrows(), returnT: BOW.returnT, returnTime: BOW.returnTime }; }, get bowArrowView() { return vmBowArrow; }, get bowTipNdc() { return bowTipNdcNow(); }, get arrowProjectiles() { return flyingArrows; }, get arrowSpeed() { return ARROW_SPEED; }, bowStart: startBowDraw, bowRelease: releaseBowDraw, bowFire: tryFireBow, get vmLookSway() { return { yawVel: VM_LOOK.yawVel, pitchVel: VM_LOOK.pitchVel, rawYawVel: VM_LOOK.rawYawVel, rawPitchVel: VM_LOOK.rawPitchVel, targetX: VM_LOOK.targetX, targetY: VM_LOOK.targetY, x: VM_LOOK.x, y: VM_LOOK.y, maxX: VM_LOOK.maxX, maxY: VM_LOOK.maxY, ref: VM_LOOK.ref, velTau: VM_LOOK.velTau, offsetTau: VM_LOOK.offsetTau }; }, treeDebug, treePositions, treeBillboards, get treeSpCounts() { return SPECIES.map((s) => s.trees.length); }, species: SPECIES.map((s) => ({ id: s.id, trunkColor: s.trunkColor, canopyColor: s.canopyColor })), boulderCount, boulderPositions, logCount, branchCount, logPositions, branchPositions, woodDiag, setDayTime: (t) => { timeOfDay = ((t % 1) + 1) % 1; if (MP && MP.online) MP.setClock(timeOfDay); }, dayLength: DAY_LENGTH, get timeOfDay() { return timeOfDay; }, chat: { get open() { return chatOpen; }, get messages() { return chatMessages; }, get input() { return chatInputEl.value; }, openChat, closeChat, sendChatMessage }, inventory: { slots: inv, dropped, defaults: () => makeDefaultInventory(), get open() { return invOpen; }, get selected() { return selected; }, get target() { return target; }, toggle: toggleInventory, selectHotbar, throwItem, tryPickup, setLocked: (v) => { locked = v; syncOverlay(); } }, build: buildAPI, deploy: deployAPI, furnace: deployAPI, foliage: foliageAPI, treeModels: treeModelAPI, buildModels: buildModelsAPI, shortGrass: shortGrassAPI, grass: shortGrassAPI, multiplayer: MP, damagePlayer, respawnPlayer, get vitals() { return vitalsSnapshot(); }, get bloodStats() { return { ...BLOOD_STATS, active: bloodDrops.length, config: BLOOD_CONFIG }; }, get arrowHitStats() { return { ...ARROW_HIT_STATS }; }, spawnBloodSplatter, get billboardDist() { return BILLBOARD_DIST; }, backpacks: backpackAPI, corpses: corpseAPI };

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  if (cabin.fireLight) {
    const t = clock.elapsedTime;
    cabin.fireLight.intensity = 2.4 + Math.sin(t * 9.3) * 0.35 + Math.sin(t * 23.7) * 0.2;
  }
  updatePlayer(dt);
  updateDeploy(dt);
  updateFurnaceHold(dt);
  updateBow(dt);
  updateViewmodel(dt);
  updateSwing(dt);
  updateArrowSupports();
  updateCorpses(dt);
  updateThrown(dt);
  updateArrows(dt);
  updateSparks(dt);
  updateBlood(dt);
  updateFallingTrees(dt);
  updateFallingLogs(dt);
  updateSky(dt);
  updateWater(clock.elapsedTime);
  updatePickupUI();
  updateBuild(dt);
  updateShortGrass(dt);
  MP.update(dt);
  renderer.render(scene, camera);
}
animate();
