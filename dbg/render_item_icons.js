// Reproducible inventory-icon renderer. For every item that has a real 3D
// model, build that exact model with the game's own builder, frame it in a
// transparent studio with real lights, render a PNG under icons/, and embed
// the PNG as a data URL in item-icons.js (the synchronous slot-icon contract).
// Run with the project server on port 8021: node dbg/render_item_icons.js
// (or BASE_URL=http://localhost:<port> for an isolated development server).
const fs = require('fs');
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const ROOT = path.join(__dirname, '..');
// The first sixteen are the original rendered-model icons; their order, pose
// and exact PNG bytes are kept unchanged. The rest convert every remaining
// flat inventory icon (hammer/doors/refined materials/ammo/medical/food) plus
// the new rock/torch/stone tools/sleeping bag/tool cupboard. Guns and clothing
// are not part of this manifest (they keep their own icons/<id>.png assets).
const ALL_ICON_IDS = [
  'axe', 'wood', 'build_plan', 'bow', 'arrow', 'pickaxe', 'door', 'ladder', 'furnace', 'chest', 'small_chest', 'code_lock', 'stone', 'metal_ore', 'high_quality_metal_ore', 'sulfur_ore',
  'hammer', 'metal_door', 'armored_door', 'metal', 'high_quality_metal', 'sulfur', 'charcoal', 'gunpowder', 'cloth', 'bandage', 'c4', 'berries', 'rifle_bullets', '9mm_bullets',
  'rock', 'torch', 'stone_axe', 'stone_pickaxe', 'sleeping_bag', 'tool_cupboard',
];
// ICON_ONLY is a development aid (e.g. ICON_ONLY=hammer,rock,torch for a quick
// preview). It never rewrites item-icons.js or the tracked icons/ directory
// unless ICON_OUT_DIR is also given explicitly.
const ICON_ONLY = process.env.ICON_ONLY ? process.env.ICON_ONLY.split(',').map((s) => s.trim()).filter(Boolean) : null;
const ICON_IDS = ICON_ONLY || ALL_ICON_IDS;
const OUT_DIR = process.env.ICON_OUT_DIR ? path.resolve(process.env.ICON_OUT_DIR) : path.join(ROOT, 'icons');
const WRITE_MANIFEST = !ICON_ONLY;
// Studio pose only (Euler XYZ on the fresh model root). Geometry/material and
// scale are never changed: the icon is this item's actual rendered mesh.
// `lit` reveals the torch's otherwise-hidden flame mesh (the lit state of the
// same model); `light` only raises studio exposure for near-black materials
// (charcoal, gunpowder) so their facets remain readable at slot size.
const ORIENT = {
  axe: { rot: [0.12, -0.14, -0.32] },
  wood: { rot: [0.18, -0.58, -0.52] },
  build_plan: { rot: [-0.17, -0.34, -0.055] },
  bow: { rot: [0.04, -0.22, 0.52] },
  arrow: { rot: [0.16, Math.PI / 2, 0.74] },
  pickaxe: { rot: [0.12, 0.17, -0.34] },
  door: { rot: [0.05, -0.43, 0] },
  ladder: { rot: [0.12, 0.30, 0.10] },
  furnace: { rot: [0.10, -0.36, 0] },
  // Three-quarter product views matching large_box.webp / small_box.webp:
  // camera sees the long front, the left end and the plank top.
  chest: { rot: [0.21, -0.52, 0] },
  small_chest: { rot: [0.30, -0.62, 0] },
  code_lock: { rot: [0.12, 0.28, 0.035] },
  stone: { rot: [0.16, 0.25, 0.08] },
  metal_ore: { rot: [0.15, 0.2, 0.10] },
  high_quality_metal_ore: { rot: [0.14, 0.18, 0.09] },
  sulfur_ore: { rot: [0.14, 0.26, 0.08] },
  // Converted flat icons. The wooden mallet and doors reuse the axe/door
  // presentation; refined materials, ammunition, cloth and medical items are
  // viewed from above-front so their stacks/boxes/cross read clearly.
  hammer: { rot: [0.12, -0.20, -0.38] },
  metal_door: { rot: [0.05, -0.43, 0] },
  armored_door: { rot: [0.05, -0.43, 0] },
  metal: { rot: [0.62, -0.52, 0.06] },
  high_quality_metal: { rot: [0.62, -0.52, 0.06] },
  sulfur: { rot: [0.38, 0.42, 0.12] },
  charcoal: { rot: [0.42, 0.45, 0.12], light: { key: 4.4, fill: 1.8, rim: 2.1, hemi: 2.2, env: 1.65 } },
  gunpowder: { rot: [0.26, 0.42, 0.06], light: { key: 3.6, fill: 1.5, rim: 1.6, hemi: 1.9, env: 1.4 } },
  cloth: { rot: [0.62, -0.46, 0.06] },
  bandage: { rot: [0.20, -0.42, -0.12] },
  c4: { rot: [0.22, -0.42, 0.02] },
  berries: { rot: [0.26, -0.32, 0.10] },
  rifle_bullets: { rot: [0.52, -0.42, 0.08] },
  '9mm_bullets': { rot: [0.52, -0.42, 0.08] },
  // New starter tools + deployables.
  rock: { rot: [0.14, -0.24, -0.36] },
  torch: { rot: [0.10, -0.28, -0.46], lit: true },
  stone_axe: { rot: [0.12, -0.14, -0.32] },
  stone_pickaxe: { rot: [0.12, 0.17, -0.34] },
  sleeping_bag: { rot: [0.95, -0.48, 0.04] },
  tool_cupboard: { rot: [0.16, -0.50, 0] },
};
const BASE_LIGHT = { key: 2.55, fill: 0.95, rim: 1.15, hemi: 1.55, env: 1.15 };
const SIZE = 256;
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 240000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 }); const errs = [];
  // A preview/bootstrap run (ICON_ONLY, or ICON_ALLOW_MISSING_BOOT_ICONS=1 on
  // the first transition run before item-icons.js covers the new starter
  // rock/torch) boots the live game with some icon URLs still unset; their
  // slot <img> request for /undefined is the only tolerated console error in
  // those modes. A normal final run requires a completely clean console.
  const allowBoot404 = !!ICON_ONLY || !!process.env.ICON_ALLOW_MISSING_BOOT_ICONS;
  page.on('console', (m) => { if (m.type() === 'error' && !(allowBoot404 && /404/.test(m.text()))) errs.push(m.text()); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(`${BASE}/index.html?room=iconstudio_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction((ids) => window.__island && window.__island.multiplayer && window.__island.multiplayer.online === true
    && typeof buildItemMesh === 'function'
    && (!ids.includes('torch') || typeof buildTorchMesh === 'function')
    && (!ids.includes('sleeping_bag') || (typeof buildSleepingBagModel === 'function' && typeof buildToolCupboardModel === 'function')), { timeout: 60000 }, ICON_IDS);
  const result = await page.evaluate(({ IDS, ORIENT, SIZE, BASE_LIGHT }) => {
    const T = THREE;
    const sr = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
    sr.outputColorSpace = T.SRGBColorSpace;
    sr.setPixelRatio(1); sr.setSize(SIZE, SIZE, false); sr.setClearColor(0x000000, 0);
    const scene = new T.Scene();
    const env = makeGunStudioEnvironment(sr);
    scene.environment = env; scene.environmentIntensity = BASE_LIGHT.env;
    const hemi = new T.HemisphereLight(0xf3f7ff, 0x77716d, BASE_LIGHT.hemi); scene.add(hemi);
    const key = new T.DirectionalLight(0xfff4df, BASE_LIGHT.key); key.position.set(3.2, 4.8, 5.5); scene.add(key);
    const fill = new T.DirectionalLight(0xd9e8ff, BASE_LIGHT.fill); fill.position.set(-4.5, 1.1, 3.4); scene.add(fill);
    const rim = new T.DirectionalLight(0xffffff, BASE_LIGHT.rim); rim.position.set(-1.6, 3.4, -4.0); scene.add(rim);
    const cam = new T.PerspectiveCamera(30, 1, 0.01, 50);
    cam.position.set(0, 0.12, 5.25); cam.lookAt(0, 0, 0);
    const out = {}, meta = {};
    for (const id of IDS) {
      const opts = ORIENT[id] || { rot: [0, 0, 0] };
      // Per-icon studio exposure for near-black models only; every other id
      // (including the original sixteen) renders with the exact base lights.
      const L = { ...BASE_LIGHT, ...(opts.light || {}) };
      key.intensity = L.key; fill.intensity = L.fill; rim.intensity = L.rim; hemi.intensity = L.hemi; scene.environmentIntensity = L.env;
      const obj = buildItemMesh(id);
      if (!obj) throw new Error('buildItemMesh returned nothing for ' + id);
      // The icon shows the lit state of the torch model (the only state change
      // is the builder's hidden-by-default flame becoming visible).
      if (opts.lit && obj.userData && obj.userData.torch && obj.userData.torch.flame) obj.userData.torch.flame.visible = true;
      obj.rotation.set(opts.rot[0], opts.rot[1], opts.rot[2]);
      obj.updateMatrixWorld(true);
      let box = new T.Box3().setFromObject(obj);
      const center = box.getCenter(new T.Vector3());
      obj.position.sub(center);
      obj.updateMatrixWorld(true);
      box = new T.Box3().setFromObject(obj);
      const size = box.getSize(new T.Vector3()); const maxDim = Math.max(size.x, size.y, size.z);
      const holder = new T.Group(); holder.name = 'icon-studio-' + id; holder.add(obj);
      holder.scale.setScalar(2.06 / maxDim);
      holder.updateMatrixWorld(true);
      scene.add(holder);
      sr.render(scene, cam);
      const url = sr.domElement.toDataURL('image/png');
      out[id] = url;
      let meshes = 0, tris = 0; obj.traverse((o) => { if (o.isMesh) { meshes++; const g = o.geometry; tris += g ? (g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0)) / 3 : 0; } });
      meta[id] = { urlLength: url.length, meshes, triangles: Math.round(tris), modelName: obj.name, modelType: obj.userData.modelType || obj.userData.droppedFromModel || null, originalSize: size.toArray() };
      scene.remove(holder);
    }
    // Preview contact sheet on a dark inventory-like translucent background;
    // this is returned separately and never used by the game.
    return new Promise((resolve) => {
      const c = document.createElement('canvas'); c.width = 4 * 280; c.height = Math.ceil(IDS.length / 4) * 300;
      const x = c.getContext('2d'); x.fillStyle = '#35383a'; x.fillRect(0, 0, c.width, c.height);
      x.font = '700 17px Segoe UI, sans-serif'; x.textAlign = 'center';
      let left = IDS.length;
      IDS.forEach((id, i) => {
        const img = new Image(); img.onload = () => {
          const col = i % 4, row = Math.floor(i / 4); const px = col * 280 + 20, py = row * 300 + 10;
          x.fillStyle = 'rgba(225,228,228,.20)'; x.fillRect(px, py, 240, 240);
          x.drawImage(img, px, py, 240, 240); x.fillStyle = '#fff'; x.fillText(id, px + 120, py + 265);
          if (--left === 0) resolve({ out, meta, sheet: c.toDataURL('image/png') });
        }; img.src = out[id];
      });
    });
  }, { IDS: ICON_IDS, ORIENT, SIZE, BASE_LIGHT });
  if (errs.length) throw new Error('Browser errors: ' + errs.join(' | '));
  fs.mkdirSync(OUT_DIR, { recursive: true });
  for (const id of ICON_IDS) {
    const data = result.out[id]; if (!data || !data.startsWith('data:image/png;base64,')) throw new Error('missing png data for ' + id);
    const buf = Buffer.from(data.slice('data:image/png;base64,'.length), 'base64');
    fs.writeFileSync(path.join(OUT_DIR, id + '.png'), buf);
    console.log(id.padEnd(26), String(buf.length).padStart(7), 'bytes', JSON.stringify(result.meta[id]));
  }
  if (WRITE_MANIFEST) {
    const module = [
      '// Generated by dbg/render_item_icons.js. Do not hand-draw these icons:',
      '// each data URL is a transparent PNG render of the item\'s actual 3D model',
      '// (the matching icons/<id>.png files are the same bytes).',
      'export const ITEM_RENDERED_ICON_URLS = {',
      ...ICON_IDS.map((id) => '  ' + JSON.stringify(id) + ': "data:image/png;base64,' + result.out[id].split(',')[1] + '",'),
      '};',
      '',
    ].join('\n');
    fs.writeFileSync(path.join(ROOT, 'item-icons.js'), module, 'utf8');
  }
  if (process.env.ICON_CONTACT_SHEET) { fs.writeFileSync(path.resolve(process.env.ICON_CONTACT_SHEET), Buffer.from(result.sheet.split(',')[1], 'base64')); }
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
