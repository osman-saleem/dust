// Dust deterministic island height field shared by the browser terrain mesh
// (client/stages/01-foundation.js consumes the DustTerrain globals) and the
// authoritative Node navigation geometry. Pure arithmetic: no DOM or Three.js.
(function installDustTerrain(root, factory) {
  'use strict';
  const terrain = factory();
  if (typeof module === 'object' && module.exports) module.exports = terrain;
  if (root) root.DustTerrain = terrain;
})(typeof globalThis !== 'undefined' ? globalThis : this, function buildDustTerrain() {
  'use strict';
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
      const fx = x - ix, fy = y - iy;
      const u = fade(fx), v = fade(fy);
      const A = p[X] + Y, B = p[X + 1] + Y;
      return lerp(
        lerp(grad(p[A], fx, fy), grad(p[B], fx - 1, fy), u),
        lerp(grad(p[A + 1], fx, fy - 1), grad(p[B + 1], fx - 1, fy - 1), u),
        v
      );
    };
  }
  const noiseA = makePerlin(1337);
  const noiseB = makePerlin(2024);
  const noiseW = makePerlin(777);
  const noiseS = makePerlin(888);
  const noiseP = makePerlin(555);
  const noiseM = makePerlin(999);
  const noiseT = makePerlin(4242);
  const noiseU = makePerlin(7777);
  const noiseR = makePerlin(3131);
  const noiseL = makePerlin(6161);
  const noiseBirch = makePerlin(5151);
  const noiseMaple = makePerlin(7373);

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

  // World scale: shape in 1x space then stretch 10x in both axes. These are
  // the exact original constants/seeds so server samples match the mesh.
  const SCALE = 10;
  function heightAt(x, z) {
    return SCALE * heightShape(x / SCALE, z / SCALE);
  }
  function heightShape(x, z) {
    const wx = x + 52 * fbm(noiseW, x * 0.0033 + 31, z * 0.0033 - 17, 3);
    const wz = z + 52 * fbm(noiseW, x * 0.0033 - 71, z * 0.0033 + 44, 3);
    const shoreR = 265 + 95 * fbm(noiseS, x * 0.0026 + 40, z * 0.0026 - 60, 3);
    const sd = shoreR - Math.hypot(x, z);
    let terr = 3.2 + 2.6 * fbm(noiseB, wx * 0.0042 + 12, wz * 0.0042 - 8, 3);
    const plainMask = smoothstep(0.30, 0.58, fbm(noiseP, x * 0.0017 + 210, z * 0.0017 + 130, 3));
    terr = mix(terr, 3.8 + 0.8 * fbm(noiseB, wx * 0.006, wz * 0.006, 2),
      plainMask * (1 - smoothstep(4.6, 7.4, terr)));
    const ridge = ridged(noiseA, wx * 0.004, wz * 0.004, 4);
    const mMask = smoothstep(-0.10, 0.35, fbm(noiseM, wx * 0.0015 + 61, wz * 0.0015 - 37, 3))
      * smoothstep(40, 150, sd);
    terr += mMask * (8 + 95 * Math.max(0, ridge));
    const benchMask = smoothstep(0.20, 0.42, fbm(noiseP, wx * 0.0019 - 15, wz * 0.0019 + 88, 3));
    const snapped = Math.round((terr - 1.6) / 9) * 9 + 1.6;
    terr = mix(terr, snapped, benchMask * smoothstep(5, 12, terr));
    const land = smoothstep(-55, 55, sd);
    return -1.6 + (terr + 1.6) * land;
  }

  // Heights at the browser's 320x320 terrain lattice, with the same linear
  // triangle interpolation as client sampleTerrain(). Float32Array matches
  // the client mesh's stored heights.
  const WORLD_SIZE = 8400;
  const SEGMENTS = 320;
  let cachedHeights = null;
  function heights() {
    if (cachedHeights) return cachedHeights;
    const w = WORLD_SIZE, n = SEGMENTS, s = n + 1;
    cachedHeights = new Float32Array(s * s);
    // PlaneGeometry is rotated -PI/2 about X before the stage assigns heights;
    // its rows then run from world z=-WORLD_SIZE/2 to +WORLD_SIZE/2 in index
    // order. Evaluate heightAt at those exact post-rotation coordinates.
    for (let iy = 0; iy <= n; iy++) {
      for (let ix = 0; ix <= n; ix++) {
        const x = -w / 2 + ix * (w / n);
        const z = -w / 2 + iy * (w / n);
        cachedHeights[iy * s + ix] = heightAt(x, z);
      }
    }
    return cachedHeights;
  }
  function sampleTerrain(x, z) {
    // Matches client/stages/02-world-scene.js sampleTerrain() row direction.
    const w = WORLD_SIZE, n = SEGMENTS, hs = heights(), s = n + 1;
    const gx = Math.min(Math.max((x + w / 2) / w * n, 0), n);
    const gz = Math.min(Math.max((z + w / 2) / w * n, 0), n);
    const ix = Math.min(Math.floor(gx), n - 1), iz = Math.min(Math.floor(gz), n - 1);
    const fx = gx - ix, fz = gz - iz;
    const h00 = hs[iz * s + ix], h10 = hs[iz * s + ix + 1];
    const h01 = hs[(iz + 1) * s + ix], h11 = hs[(iz + 1) * s + ix + 1];
    if (fx + fz <= 1) return h00 * (1 - fx - fz) + h01 * fz + h10 * fx;
    return h01 * (1 - fx) + h11 * (fx + fz - 1) + h10 * (1 - fz);
  }

  return { mulberry32, makePerlin, noiseA, noiseB, noiseW, noiseS, noiseP, noiseM, noiseT, noiseU,
    noiseR, noiseL, noiseBirch, noiseMaple, fbm, ridged, smoothstep, mix, SCALE, heightAt, heightShape,
    WORLD_SIZE, SEGMENTS, sampleTerrain };
});
