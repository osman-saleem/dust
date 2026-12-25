'use strict';
// Dust client stage: Renderer, camera, scene/fog, sky day-night cycle, terrain mesh, detail textures and tree geometry/textures/meshes.
// Loaded in manifest order by client/boot.js as a classic script so stages share
// the same global lexical environment. See client/README.md before editing.
// ---------------- Scene ----------------
const scene = new THREE.Scene();
// Distance fog: three.js fades every fragment by its view-space depth (the
// same info a depth map carries), smoothly between near and far — a gradient,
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

// Let the browser discard the back buffer after presentation (explicit
// readback helpers may render to a target; normal screenshots use the
// compositor). Asking for the high-performance GPU and a bounded DPR avoids
// wasting fill rate on integrated GPUs / very high DPI displays. The low-end
// profile drops MSAA, uses a cheaper opaque backbuffer and renders a bounded
// internal pixel budget that CSS scales to the window (adaptive scaling can
// lower it further when frames run behind the 50 fps target).
const rendererInit = { antialias: DUST_QUALITY.antialias, preserveDrawingBuffer: false, powerPreference: 'high-performance' };
if (DUST_QUALITY.lowEnd) { rendererInit.alpha = false; rendererInit.stencil = false; }
const renderer = new THREE.WebGLRenderer(rendererInit);
renderer.setSize(window.innerWidth, window.innerHeight);
if (DUST_QUALITY.lowEnd) {
  const cssArea = Math.max(1, window.innerWidth * window.innerHeight);
  const baseScale = Math.max(0.5, Math.min(0.8, Math.sqrt(560000 / cssArea)));
  DUST_QUALITY.renderScaleMax = baseScale;
  DUST_QUALITY.renderScale = baseScale;
  DUST_QUALITY.renderScaleMin = Math.max(0.4, baseScale * 0.58);
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5, DUST_QUALITY.lowEnd ? DUST_QUALITY.renderScale : 1.5));
function applyLowEndRenderScale(scale) {
  if (!DUST_QUALITY.lowEnd) return;
  const next = Math.max(DUST_QUALITY.renderScaleMin, Math.min(DUST_QUALITY.renderScaleMax, Number(scale) || DUST_QUALITY.renderScale));
  if (Math.abs(next - DUST_QUALITY.renderScale) < 0.01) return;
  DUST_QUALITY.renderScale = next;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5, next));
  DUST_QUALITY.scaleChanges++;
}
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
// One full day is 60 minutes of play time: 45 minutes of daylight and 15
// minutes of night, driven by the shared client/server clock in
// shared/day-cycle.js. timeOfDay runs 0..1 with 0 = sunrise, 0.25 = noon,
// 0.5 = sunset, 0.75 = midnight: the sun arc and therefore the sky/lighting
// transition stay exactly as before, while the clock spends 2700 s in the
// light half [0, 0.5) (rate 1/5400 per second) and 900 s in the dark half
// [0.5, 1) (rate 1/1800 per second). The sun rides a circle through the zenith
// (any plane containing the up axis does, so a single cos/sin pair gives it a
// real arc); the moon sits on the exact opposite side, and a point-sphere of
// stars fades in once the sun is down.
const DAY_CYCLE = globalThis.DustDayCycle;
const DAY_LENGTH = DAY_CYCLE ? DAY_CYCLE.DAY_LENGTH : 3600; // seconds per full cycle (45 min day + 15 min night)
let timeOfDay = 0.30; // start in morning light
// 0 = daylight, 1 = deep night. Viewmodels sample this same outside darkness
// (tools/bow are in the world-lit camera rig; firearms use an overlay studio).
let worldNightAmount = 0;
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
  // Same piecewise-rate advance the authoritative Room uses: 45 min of light
  // (timeOfDay 0..0.5) + 15 min of dark (0.5..1) = 60 min per full cycle.
  if (DAY_CYCLE) timeOfDay = DAY_CYCLE.advanceTimeOfDay(timeOfDay, dt);
  else timeOfDay = (timeOfDay + dt / DAY_LENGTH) % 1;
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
  worldNightAmount = nightT;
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
  // The high-quality ore's studio reflections/self-fill are not scene-lit;
  // fade them to a dark matte under the same night factor that dims the island.
  if (typeof applyResourceNightLighting === 'function') applyResourceNightLighting();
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
const TERRAIN_SEGMENTS = DUST_QUALITY.terrainSegments;
const heights = new Float32Array((TERRAIN_SEGMENTS + 1) * (TERRAIN_SEGMENTS + 1));
const terrainGeo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, TERRAIN_SEGMENTS, TERRAIN_SEGMENTS);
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
  tex.anisotropy = DUST_QUALITY.lowEnd ? 2 : renderer.capabilities.getMaxAnisotropy();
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
// index buffer into triangles (h00,h01,h10) and (h01,h11,h10) — the
// barycentric formulas below reproduce the GPU's linear interpolation.
function sampleTerrain(x, z) {
  const gx = THREE.MathUtils.clamp((x + WORLD_SIZE / 2) / WORLD_SIZE * TERRAIN_SEGMENTS, 0, TERRAIN_SEGMENTS);
  const gz = THREE.MathUtils.clamp((z + WORLD_SIZE / 2) / WORLD_SIZE * TERRAIN_SEGMENTS, 0, TERRAIN_SEGMENTS);
  const ix = Math.min(Math.floor(gx), TERRAIN_SEGMENTS - 1);
  const iz = Math.min(Math.floor(gz), TERRAIN_SEGMENTS - 1);
  const fx = gx - ix, fz = gz - iz;
  const s = TERRAIN_SEGMENTS + 1;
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
// and the tip-lie-shrink animation are identical for all of them — a felled
// tree falls the same way no matter what grew on it.
// Placement: a jittered lattice (never a visible grid) whose per-cell
// acceptance is gated by the zone weights, so forests arrive in patches
// with bare gaps and dense thickets instead of uniform random scatter.
// Eligibility fades out before the rock, sand and snow color bands, so trees
// stand on grass only.
const TREE_MAX_DENSITY = 1 / 480; // peak trees per m^2, an eighth of the old 1/60
const TREE_SCALE = 5; // world-scale bump: the ~10 m models read ~50 m here
const BILLBOARD_DIST = DUST_QUALITY.lodDistance; // meters: past this, trees render as camera-facing sprites
const CHOP_HITS = 20; // axe swings needed to fell a tree
const DYNAMIC_TREE_SLOTS = 128; // reserved zero-matrix slots per species for chat-spawned trees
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
  tex.anisotropy = DUST_QUALITY.lowEnd ? 2 : Math.min(8, renderer.capabilities.getMaxAnisotropy());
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
  tex.anisotropy = DUST_QUALITY.lowEnd ? 2 : Math.min(8, renderer.capabilities.getMaxAnisotropy());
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
const treeLobes = (list, detail = 0) => mergeParts(list.map(([r, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0]) => {
  // One icosahedron subdivision is plenty at world tree scale: the former
  // detail=1 crowns had 4× the triangles (80 per lobe) while reading as the
  // same faceted leaf mass at any play distance. Keep the authored lobes,
  // transforms and materials; drop the invisible interior tessellation.
  const g = new THREE.IcosahedronGeometry(r, 0);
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
      const geos = [new THREE.CylinderGeometry(0.15, 0.39, 4.15, 6, 1, false).translate(0, 2.075, 0)];
      geos.push(...treeRoots(6, 0.64, 0.160, 4, 0.16, 0.19));
      for (let k = 0; k < 7; k++) {
        const a = k * 2.399 + 0.4, y = 2.25 + k * 0.24, reach = 0.52 + 0.18 * Math.sin(k * 1.7);
        geos.push(treeLimb(Math.cos(a) * 0.08, y, -Math.sin(a) * 0.08, Math.cos(a) * reach, y + 0.10, -Math.sin(a) * reach, 0.022, 0.085, 4, 1, true));
      }
      return mergeParts(geos);
    })(),
    canopy: (() => {
      const geos = [];
      const tiers = [[2.34, 2.12, 3.70, 5], [2.02, 2.02, 4.92, 5], [1.68, 1.92, 6.10, 5], [1.33, 1.82, 7.24, 5], [0.96, 1.72, 8.42, 5], [0.60, 1.68, 9.52, 5], [0.30, 1.28, 10.34, 5]];
      for (let ti = 0; ti < tiers.length; ti++) {
        const [r, h, y, sides] = tiers[ti];
        geos.push(new THREE.ConeGeometry(r, h, sides, 1, false).translate(0, y, 0));
        if (ti < 6) {
          for (let k = 0; k < 4; k++) {
            const a = k * Math.PI / 2 + ti * 0.62, br = r * 0.54, bh = h * 0.88;
            const g = new THREE.ConeGeometry(br, bh, 4, 1, false);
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
      const geos = [new THREE.CylinderGeometry(0.105, 0.245, 5.3, 6, 1, false).translate(0, 2.65, 0)];
      geos.push(treeLimb(-0.04, 1.35, 0.03, -0.66, 4.95, 0.22, 0.035, 0.115, 4, 2, true));
      geos.push(treeLimb(0.05, 1.25, -0.02, 0.60, 4.55, -0.36, 0.035, 0.105, 4, 2, true));
      geos.push(treeLimb(0.02, 3.40, 0.0, 0.92, 4.75, 0.35, 0.028, 0.070, 4, 1, true));
      geos.push(treeLimb(-0.02, 3.65, 0.0, -0.80, 5.05, -0.32, 0.026, 0.065, 4, 1, true));
      geos.push(treeLimb(0.0, 4.15, 0.02, 0.35, 5.75, 0.55, 0.022, 0.055, 4, 1, true));
      geos.push(treeLimb(0.0, 4.30, -0.03, -0.25, 6.10, -0.45, 0.020, 0.050, 4, 1, true));
      geos.push(...treeRoots(4, 0.44, 0.072, 4, 0.20, 0.14));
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
      const geos = [new THREE.CylinderGeometry(0.255, 0.48, 3.0, 6, 1, false).translate(0, 1.5, 0)];
      geos.push(...treeRoots(6, 0.62, 0.175, 4, 0.16, 0.20));
      const limbs = [
        [1.38, 4.00, 0.45, 0.075, 0.19], [-1.35, 3.90, -0.32, 0.075, 0.19],
        [0.35, 4.15, -1.15, 0.070, 0.18], [-0.30, 3.85, 1.20, 0.070, 0.18],
      ];
      for (const [x, y, z, rt, rb] of limbs) geos.push(treeLimb(0, 2.05, 0, x, y, z, rt, rb, 5, 2, true));
      const twigs = [
        [0.68, 3.02, 0.22, 1.95, 4.25, 0.80, 0.040, 0.085], [-0.68, 3.00, -0.16, -1.90, 4.20, -0.88, 0.040, 0.085],
        [0.18, 3.15, -0.56, 0.62, 4.35, -1.92, 0.036, 0.080], [-0.15, 2.98, 0.60, -0.62, 4.25, 1.95, 0.036, 0.080],
      ];
      for (const [sx, sy, sz, ex, ey, ez, rt, rb] of twigs) geos.push(treeLimb(sx, sy, sz, ex, ey, ez, rt, rb, 4, 1, true));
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
      const geos = [new THREE.CylinderGeometry(0.085, 0.26, 6.2, 6, 1, false).translate(0, 3.1, 0)];
      geos.push(...treeRoots(5, 0.50, 0.100, 4, 0.15, 0.14));
      for (let k = 0; k < 5; k++) {
        const a = k * 2.20 + 0.8, y = 1.42 + k * 0.32, reach = 0.42 + 0.13 * Math.sin(k * 2.1);
        geos.push(treeLimb(Math.cos(a) * 0.08, y, -Math.sin(a) * 0.08, Math.cos(a) * reach, y + 0.02, -Math.sin(a) * reach, 0.018, 0.045, 4, 1, true));
      }
      return mergeParts(geos);
    })(),
    canopy: (() => {
      const geos = [];
      const tiers = [[2.05, 2.20, 3.75, 5], [1.78, 2.05, 5.05, 5], [1.50, 1.95, 6.30, 5], [1.20, 1.85, 7.50, 5], [0.92, 1.72, 8.65, 5], [0.65, 1.58, 9.75, 5], [0.42, 1.42, 10.70, 5], [0.24, 1.10, 11.35, 5]];
      for (let ti = 0; ti < tiers.length; ti++) {
        const [r, h, y, sides] = tiers[ti];
        geos.push(new THREE.ConeGeometry(r, h, sides, 1, false).translate(0, y, 0));
        if (ti < 6) {
          for (let k = 0; k < 4; k++) {
            const a = k * Math.PI / 2 + ti * 0.53 + 0.4, br = r * 0.52, bh = h * 0.88;
            const g = new THREE.ConeGeometry(br, bh, 4, 1, false);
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
