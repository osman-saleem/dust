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

// ---------------- Graphics quality profile ----------------
// Low-end mode is automatic on integrated/software GPUs (the 10-year-old
// laptop case) and can be forced with ?quality=low / ?quality=high. It keeps
// the same world, physics, crafting and multiplayer rules; only rendering
// frequency, instance draw ranges, resolution and light/material cost change.
// The high-quality path stays byte-for-byte compatible in behaviour so the
// existing visual probes continue to exercise it on discrete GPUs.
const DUST_QUALITY = (() => {
  const params = new URLSearchParams(location.search);
  const valid = (v) => v === 'low' || v === 'high';
  let gpu = '', gpuKnown = false;
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      gpu = String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) || '');
      gpuKnown = true;
      const lose = gl.getExtension('WEBGL_lose_context');
      if (lose) lose.loseContext();
    }
  } catch (e) { /* detection is best-effort */ }
  let saved = '';
  try { saved = localStorage.getItem('dust.quality') || ''; } catch (e) { /* private mode */ }
  const forced = String(params.get('quality') || '').toLowerCase();
  let mode = valid(forced) ? forced : (valid(saved) ? saved : null);
  let source = valid(forced) ? 'url' : (valid(saved) ? 'saved' : 'auto');
  let reason = source === 'auto' ? 'automatic GPU detection' : (source + ' override');
  if (!mode) {
    // Integrated Intel/AMD, mobile GPUs and software rasterizers all take the
    // low-end path. Discrete NVIDIA/AMD cards keep the full-detail path.
    // Software rasterizers are deliberately NOT auto-classified: headless CI
    // probes run on SwiftShader and assert the historical high-quality
    // contracts. Real laptops expose an Intel/AMD integrated GPU string here;
    // anyone on a software fallback can still opt in with ?quality=low.
    const lowGpu = /intel|hd graphics|uhd graphics|gma|iris\(tm\)|iris graphics|basic render|mali|adreno|powervr|radeon\(tm\) graphics|radeon graphics|radeon hd|radeon r[2-9]|radeon.*m[0-9]|vega/i;
    if (lowGpu.test(gpu)) { mode = 'low'; reason = 'integrated/software GPU: ' + gpu; }
    else if (!gpuKnown) {
      const cores = Number(navigator.hardwareConcurrency) || 0;
      const mem = Number(navigator.deviceMemory) || 0;
      if ((cores && cores <= 2) || (mem && mem <= 2)) { mode = 'low'; reason = 'limited CPU/memory'; }
    }
    if (!mode) { mode = 'high'; reason = gpuKnown ? 'discrete GPU: ' + gpu : 'default'; }
  }
  const lowEnd = mode === 'low';
  return {
    mode, lowEnd, source, reason, gpu, gpuKnown,
    // Rendering knobs used by later stages. The low-end LOD radius is shared by
    // trees, ground foliage and berries; high quality keeps the historical 300 m.
    lodDistance: lowEnd ? 95 : 300,
    foliageNearMargin: 18,
    foliageRebuildMeters: 8,
    resourceDrawDistance: lowEnd ? 88 : 0,
    // Keep the terrain grid identical in both modes: sampleTerrain() is used
    // by every client to place trees/foliage/berries/colliders and to assign
    // multiplayer IDs. A different grid would desync low-end clients from
    // full-detail ones, so geometry stays 320² and only material cost changes.
    terrainSegments: SEGMENTS,
    antialias: !lowEnd,
    renderScale: 1,
    renderScaleMin: 0.45,
    renderScaleMax: 1,
    fps: 0,
    targetFps: 50,
    scaleChanges: 0,
    lastScaleReason: 'initial',
  };
})();
document.documentElement.dataset.quality = DUST_QUALITY.mode;

// ---------------- Seeded Perlin noise / island height field ----------------
// The deterministic noise and height field live in shared/terrain-height.js:
// the browser mesh and authoritative Node navigation sample the same values.
const { mulberry32, makePerlin, noiseA, noiseB, noiseW, noiseS, noiseP, noiseM, noiseT, noiseU, noiseR, noiseL,
  noiseBirch, noiseMaple, fbm, ridged, smoothstep, mix, SCALE, heightAt } = globalThis.DustTerrain;
