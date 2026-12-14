// Verbatim copy of the noise + heightAt from main.js, to find the source of
// the ~40m vertical wall seen near x=-95..-150, z=0..-16.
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
      lerp(grad(p[A], fx, fy - 1), grad(p[B], fx - 1, fy - 1), u),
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

function terms(x, z) {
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
  const mount = mMask * (8 + 85 * Math.max(0, ridge));
  terr += mount;
  const benchMask = smoothstep(0.20, 0.42, fbm(noiseP, wx * 0.0019 - 15, wz * 0.0019 + 88, 3));
  const snapped = Math.round((terr - 1.6) / 9) * 9 + 1.6;
  terr = mix(terr, snapped, benchMask * smoothstep(5, 12, terr));
  const land = smoothstep(-55, 55, sd);
  const h = -1.6 + (terr + 1.6) * land;
  return { wx, wz, sd, ridge, mMask, mount, benchMask, snapped, land, h, preBench: terr };
}

// 1) fine profile along z at x=-150 across both cliffs
for (const [z0, z1] of [[22, -22]]) {
  console.log(`=== z profile at x=-150, step 1 ===`);
  for (let z = z0; z >= z1; z -= 1) {
    const t = terms(-150, z);
    console.log(`z=${z} h=${t.h.toFixed(1)} ridge=${t.ridge.toFixed(3)} mMask=${t.mMask.toFixed(3)} mount=${t.mount.toFixed(1)} bench=${t.benchMask.toFixed(2)} wx=${t.wx.toFixed(1)} wz=${t.wz.toFixed(1)}`);
  }
}

// 2) profile along x at z=0
console.log('=== x profile at z=0 ===');
for (let x = -170; x <= -80; x += 2) {
  const t = terms(x, 0);
  console.log(`x=${x} h=${t.h.toFixed(1)} mount=${t.mount.toFixed(1)} bench=${t.benchMask.toFixed(2)}`);
}

// 3) find the largest |dh/dz| over the whole land area, coarse grid
let worst = { d: 0 };
for (let z = -400; z <= 400; z += 4) {
  for (let x = -400; x <= 400; x += 4) {
    const d = Math.abs(terms(x + 4, z).h - terms(x, z).h);
    if (d > worst.d) worst = { d, x, z };
  }
}
console.log('=== worst 4m step in x ===', JSON.stringify(worst));
let worstZ = { d: 0 };
for (let z = -400; z <= 400; z += 4) {
  for (let x = -400; x <= 400; x += 4) {
    const d = Math.abs(terms(x, z + 4).h - terms(x, z).h);
    if (d > worstZ.d) worstZ = { d, x, z };
  }
}
console.log('=== worst 4m step in z ===', JSON.stringify(worstZ));