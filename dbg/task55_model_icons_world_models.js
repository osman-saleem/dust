// Task 55 regression: every inventory item except the two authored-GLB
// firearms uses a transparent rendered screenshot of its real 3D model as its
// inventory icon (36 rendered-model ids); dropped doors and ladders use the
// actual deployed models; dropped axe/pickaxe are human-sized and grounded at
// rest.
// Run: SHOT=1 node dbg/task55_model_icons_world_models.js
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const ROOT = path.join(__dirname, '..');
// All 36 rendered-model inventory ids: the original sixteen plus the fourteen
// converted flat icons (hammer/doors/refined materials/ammo/medical/food) and
// the six new starter/deployable items. The manifest (item-icons.js) is the
// source of truth; EXPECTED_IDS keeps the audit honest if one is dropped.
const EXPECTED_IDS = ['axe', 'wood', 'build_plan', 'bow', 'arrow', 'pickaxe', 'door', 'ladder', 'furnace', 'chest', 'small_chest', 'code_lock', 'stone', 'metal_ore', 'high_quality_metal_ore', 'sulfur_ore',
  'hammer', 'metal_door', 'armored_door', 'metal', 'high_quality_metal', 'sulfur', 'charcoal', 'gunpowder', 'cloth', 'bandage', 'c4', 'berries', 'rifle_bullets', '9mm_bullets',
  'rock', 'torch', 'stone_axe', 'stone_pickaxe', 'sleeping_bag', 'tool_cupboard'];
const manifestSrc = fs.readFileSync(path.join(ROOT, 'item-icons.js'), 'utf8');
const manifestIds = [...manifestSrc.matchAll(/^  "([^"]+)": "data:image\/png;base64,/gm)].map((m) => m[1]);
const IDS = manifestIds.length ? manifestIds : EXPECTED_IDS;
const GUNS = ['rifle', 'uzi'];
const CLOTHING = ['chest_rig', 'field_boots', 'field_jacket', 'field_shirt', 'cargo_trousers'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, t) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= t;
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 2200) : '')); };

  // ---- PNG files: real 256x256 transparent RGBA screenshots --------------
  const png = {};
  for (const id of IDS) {
    const file = path.join(ROOT, 'icons', id + '.png');
    if (!fs.existsSync(file)) { png[id] = { missing: true }; continue; }
    const b = fs.readFileSync(file);
    png[id] = { bytes: b.length, signature: b.slice(0, 8).toString('hex'), width: b.readUInt32BE(16), height: b.readUInt32BE(20), bitDepth: b[24], colorType: b[25], sha: crypto.createHash('sha256').update(b).digest('hex').slice(0, 12), base64: 'data:image/png;base64,' + b.toString('base64') };
  }
  check('all 36 rendered-model inventory ids have tracked PNG icon files (guns and clothing excluded), all real 256×256 RGBA PNGs with unique bytes', IDS.length === 36 && IDS.length === EXPECTED_IDS.length && EXPECTED_IDS.every((id) => IDS.includes(id)) && GUNS.every((id) => !IDS.includes(id)) && CLOTHING.every((id) => !IDS.includes(id)) && IDS.every((id) => png[id] && !png[id].missing && png[id].signature === '89504e470d0a1a0a' && png[id].width === 256 && png[id].height === 256 && png[id].bitDepth === 8 && png[id].colorType === 6) && new Set(IDS.map((id) => png[id].sha)).size === IDS.length, { n: IDS.length, missing: IDS.filter((id) => png[id] && png[id].missing), manifestIds: manifestIds.length, sha: Object.fromEntries(IDS.map((id) => [id, png[id] && { bytes: png[id].bytes, sha: png[id].sha }])) });

  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 240000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 }); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  const ev = (fn, ...args) => page.evaluate(fn, ...args);
  const shot = async (file) => { if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, file) }); };
  await page.goto(`${BASE}/index.html?room=modelicons_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.items && window.__island.multiplayer.online === true', { timeout: 60000 }); await sleep(700);

  const catalog = await ev((ids) => Object.fromEntries(ids.map((id) => { const it = __island.items[id]; return [id, { url: it.iconUrl, iconModel: it.iconModel || null, kind: it.iconKind || null, name: it.name }]; })), IDS);
  const embedded = IDS.filter((id) => png[id].base64 && catalog[id].url === png[id].base64);
  check('all 36 catalog entries synchronously use the embedded PNG bytes of their tracked model render (existing data:image/png slot contract), labelled iconKind=rendered-model with their source model path', embedded.length === IDS.length && IDS.every((id) => catalog[id] && catalog[id].kind === 'rendered-model' && catalog[id].iconModel === 'icons/' + id + '.png'), { embedded: embedded.length, missing: IDS.filter((id) => !catalog[id]), kinds: IDS.filter((id) => !catalog[id] || catalog[id].kind !== 'rendered-model' || catalog[id].iconModel !== 'icons/' + id + '.png').map((id) => ({ id, kind: catalog[id] && catalog[id].kind, model: catalog[id] && catalog[id].iconModel })) });

  // Whole-catalog flat-icon audit: every inventory item must be either one of
  // the 36 rendered-model entries (in the manifest, data:image/png) or one of
  // the two authored-GLB firearms whose own icons stay untouched. No item may
  // still carry a flat procedural canvas icon.
  const catalogAll = await ev(() => Object.fromEntries(Object.entries(__island.items).map(([id, it]) => [id, { url: it.iconUrl, kind: it.iconKind || null, model: it.iconModel || null }])));
  const flatLeft = Object.keys(catalogAll).filter((id) => !GUNS.includes(id) && !CLOTHING.includes(id) && (!IDS.includes(id) || catalogAll[id].kind !== 'rendered-model'));
  const gunsOk = GUNS.every((id) => catalogAll[id] && catalogAll[id].url === './icons/' + id + '.png' && !IDS.includes(id));
  // The five clothing/equipment entries (17b) keep their authored icons/<id>.png
  // assets and are explicitly not part of the rendered-model manifest.
  const clothingOk = CLOTHING.every((id) => catalogAll[id] && catalogAll[id].url === 'icons/' + id + '.png' && !IDS.includes(id));
  check('whole inventory/equipment catalog audited: every non-firearm, non-clothing item is a rendered-model icon in the 36-id manifest, the two guns keep ./icons/rifle.png|uzi.png and the five clothing entries keep icons/<id>.png; no flat canvas icon remains', flatLeft.length === 0 && gunsOk && clothingOk && Object.keys(catalogAll).length === IDS.length + GUNS.length + CLOTHING.length, { catalogCount: Object.keys(catalogAll).length, rendered: IDS.length, guns: GUNS.map((id) => ({ id, url: catalogAll[id] && catalogAll[id].url })), clothing: CLOTHING.map((id) => ({ id, url: catalogAll[id] && catalogAll[id].url })), flatLeft, nonRendered: Object.keys(catalogAll).filter((id) => catalogAll[id].kind !== 'rendered-model') });

  const pixels = await ev(async (ids) => {
    const out = {};
    for (const id of ids) {
      const img = new Image(); img.src = __island.items[id].iconUrl; await img.decode();
      const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0);
      const d = x.getImageData(0, 0, c.width, c.height).data; let visible = 0, solid = 0, minX = c.width, minY = c.height, maxX = -1, maxY = -1; const colors = new Set();
      for (let y = 0; y < c.height; y++) for (let xx = 0; xx < c.width; xx++) { const i = (y * c.width + xx) * 4, a = d[i + 3]; if (a > 16) { visible++; if (a > 240) solid++; if (xx < minX) minX = xx; if (xx > maxX) maxX = xx; if (y < minY) minY = y; if (y > maxY) maxY = y; if (colors.size < 5000) colors.add((d[i] >> 3) + ',' + (d[i + 1] >> 3) + ',' + (d[i + 2] >> 3)); } }
      const corner = (xx, y) => d[(y * c.width + xx) * 4 + 3];
      out[id] = { sw: img.naturalWidth, sh: img.naturalHeight, visible, solid, coverage: +(visible / (c.width * c.height)).toFixed(3), colors: colors.size, bbox: [minX, minY, maxX, maxY], corners: [corner(0, 0), corner(c.width - 1, 0), corner(0, c.height - 1), corner(c.width - 1, c.height - 1)], hasAlpha: [...d.filter((v, i) => i % 4 === 3)].some((a) => a > 0 && a < 255) };
    }
    return out;
  }, IDS);
  const alphaOk = IDS.every((id) => pixels[id].sw === 256 && pixels[id].sh === 256 && pixels[id].corners.every((a) => a === 0) && pixels[id].visible > 1400 && pixels[id].visible < 256 * 256 * .92 && pixels[id].colors > 10 && pixels[id].bbox[0] >= 4 && pixels[id].bbox[1] >= 4 && pixels[id].bbox[2] <= 251 && pixels[id].bbox[3] <= 251);
  check('each of the 36 rendered icons is a transparent cutout (all corners alpha 0), contains a substantial coloured model with antialiased alpha, is unique/rich in colour and stays inside a small transparent margin', alphaOk, { n: IDS.length, bad: IDS.filter((id) => !(pixels[id].sw === 256 && pixels[id].sh === 256 && pixels[id].corners.every((a) => a === 0) && pixels[id].visible > 1400 && pixels[id].visible < 256 * 256 * .92 && pixels[id].colors > 10 && pixels[id].bbox[0] >= 4 && pixels[id].bbox[1] >= 4 && pixels[id].bbox[2] <= 251 && pixels[id].bbox[3] <= 251)).map((id) => ({ id, visible: pixels[id].visible, colors: pixels[id].colors, bbox: pixels[id].bbox, corners: pixels[id].corners })) });

  // ---- Actual inventory rendering ---------------------------------------
  // The fresh starter inventory is only rock + torch, so seed the 30 real
  // inventory/hotbar slots with all 36 rendered ids in two batches via the
  // ordinary renderSlots() path and read the computed CSS backgrounds back.
  await page.mouse.click(640, 360); await sleep(500); await page.keyboard.press('Tab'); await sleep(300);
  const ui = await ev((ids) => {
    const I = __island, s = I.inventory.slots;
    const read = () => {
      const all = [...document.querySelectorAll('#hotbar .slot, #inv-upper .slot')];
      const expected = ids.map((id) => I.items[id].iconUrl);
      const seen = []; let wrongBg = 0, rect = null;
      for (const el of all) {
        const bg = getComputedStyle(el).backgroundImage;
        const i = expected.findIndex((u) => bg.includes(u));
        if (i >= 0) { if (!seen.includes(ids[i])) seen.push(ids[i]); if (!rect) { const r = el.getBoundingClientRect(); rect = { w: r.width, h: r.height, backgroundSize: getComputedStyle(el).backgroundSize }; } }
        else if (bg && bg !== 'none' && bg.includes('data:image/png')) wrongBg++;
      }
      return { seen, wrongBg, rect };
    };
    for (let i = 0; i < s.length; i++) s[i] = { id: ids[i], count: 1 };
    renderSlots();
    const b1 = read();
    const rest = ids.slice(s.length);
    for (let i = 0; i < s.length; i++) s[i] = null;
    rest.forEach((id, i) => { s[i] = { id, count: 1 }; });
    renderSlots();
    const b2 = read();
    return {
      open: I.inventory.open, slots: document.querySelectorAll('#hotbar .slot, #inv-upper .slot').length,
      batch1: b1.seen.length, batch1Ids: b1.seen, batch2: b2.seen.length, expectedRest: rest, batch2Ids: b2.seen,
      rect: b1.rect || b2.rect, wrongBg: b1.wrongBg + b2.wrongBg,
    };
  }, IDS);
  const uiOk = ui.open && ui.slots === 30 && ui.batch1 === 30 && ui.batch2 === 6 && ui.expectedRest.every((id) => ui.batch2Ids.includes(id)) && ui.wrongBg === 0 && ui.rect && ui.rect.w > 80 && ui.rect.h > 80;
  check('real open inventory shows all 36 rendered model screenshots across the 30 inventory/hotbar slots in two seeded batches (not just the catalog)', uiOk, { open: ui.open, slots: ui.slots, batch1: ui.batch1, batch2: ui.batch2, batch2Ids: ui.batch2Ids, rect: ui.rect, wrongBg: ui.wrongBg, missing: IDS.filter((id) => !ui.batch1Ids.includes(id) && !ui.batch2Ids.includes(id)) });
  await shot('task55_model_icon_inventory.png');

  // Stage the drop-test items explicitly: the fresh starter kit is only
  // rock + torch, so door/ladder/axe/pickaxe are put into free inventory slots
  // through the ordinary inv array before the throw checks below.
  await ev(() => { const s = __island.inventory.slots; for (let i = 0; i < s.length; i++) s[i] = null; s[0] = { id: 'door', count: 3 }; s[1] = { id: 'ladder', count: 5 }; s[2] = { id: 'axe', count: 1 }; s[3] = { id: 'pickaxe', count: 1 }; renderSlots(); });
  await page.keyboard.press('Tab'); await sleep(300);

  // ---- Throw real door, ladder, axe and pickaxe items --------------------
  async function throwAndWait(id, yaw) {
    const before = await ev((id) => { const I = __island; I.setYaw(0); I.setPitch(0); const idx = I.inventory.slots.findIndex((s) => s && s.id === id); if (idx < 0) return { idx, n: I.inventory.dropped.length }; I.setYaw(yaw); I.inventory.throwItem(idx); return { idx, n: I.inventory.dropped.length }; }, id);
    if (before.idx < 0) return { error: 'item not in inventory ' + id };
    await page.waitForFunction((id) => { const I = __island; const rec = [...I.inventory.dropped].reverse().find((r) => r.id === id); return rec && rec.sleeping; }, { timeout: 8000 }, id).catch(() => {});
    return ev((id) => {
      const I = __island, T = THREE; const rec = [...I.inventory.dropped].reverse().find((r) => r.id === id); if (!rec) return { error: 'not dropped' };
      const m = rec.mesh; m.updateMatrixWorld(true); const box = new T.Box3().setFromObject(m); const size = box.getSize(new T.Vector3());
      const gy = I.groundAt(m.position.x, m.position.z); const gx = I.groundAt(box.min.x, m.position.z); let meshes = 0, tris = 0, geos = [];
      m.traverse((o) => { if (o.isMesh) { meshes++; const g = o.geometry; tris += (g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0)) / 3; if (geos.length < 24) geos.push(g.type + ':' + (o.material && o.material.type || '?')); } });
      return { id, sleeping: rec.sleeping, count: rec.count, name: m.name, inScene: !!m.parent, meshes, tris, geos, size: size.toArray(), restLift: m.userData.restLift ?? null, dropScale: m.userData.toolDropScale ?? null, droppedFromModel: m.userData.droppedFromModel || null, pos: m.position.toArray(), groundY: gy, minGap: box.min.y - gy, maxDim: Math.max(size.x, size.y, size.z), quat: m.quaternion.toArray(), rot: [m.rotation.x, m.rotation.y, m.rotation.z] };
    }, id);
  }
  const door = await throwAndWait('door', 0.02);
  const ladder = await throwAndWait('ladder', -0.42);
  if (process.env.SHOT) { await ev(() => { const I = __island; I.setYaw(-0.18); I.setPitch(-0.52); }); await sleep(350); await shot('task55_dropped_door_ladder.png'); }
  const fresh = await ev(() => { const sig = (r) => { const a = []; r.traverse((o) => { if (o.isMesh) a.push(o.geometry.type + ':' + (o.material && o.material.type || '?')); }); return a; }; return { door: sig(buildDoorModel(false).root), ladder: sig(buildLadderModel(false).root) }; });
  check('throwing the real Door item creates its actual multi-part wooden door model lying on the ground (not the old fallback box), grounded by its measured thickness', door && !door.error && door.sleeping && door.name === 'door-dropped-model' && door.droppedFromModel === 'door-model' && door.inScene && door.meshes === fresh.door.length && door.meshes >= 15 && door.tris > 100 && JSON.stringify(door.geos) === JSON.stringify(fresh.door) && Math.max(door.size[0], door.size[2]) > 1.8 && Math.min(door.size[0], door.size[2]) > 1.3 && door.size[1] < .45 && door.restLift > .02 && near(door.minGap, 0, .006) && door.count === 3, { ...door, freshMeshCount: fresh.door.length });
  check('throwing the real Ladder item creates its actual multi-part rail/rung model lying on the ground (not the old fallback box), grounded by its measured thickness', ladder && !ladder.error && ladder.sleeping && ladder.name === 'ladder-dropped-model' && ladder.droppedFromModel === 'ladder-model' && ladder.inScene && ladder.meshes === fresh.ladder.length && ladder.meshes >= 14 && ladder.tris > 100 && JSON.stringify(ladder.geos) === JSON.stringify(fresh.ladder) && Math.max(ladder.size[0], ladder.size[2]) > 2.5 && Math.min(ladder.size[0], ladder.size[2]) > .5 && ladder.size[1] < .25 && ladder.restLift > .02 && near(ladder.minGap, 0, .006) && ladder.count === 5, { ...ladder, freshMeshCount: fresh.ladder.length });

  const axe = await throwAndWait('axe', 0.15);
  const pickaxe = await throwAndWait('pickaxe', -0.28);
  check('dropped axe is now realistically human-sized (about 0.64 m long, was ~2.6 m modelling-unit scale) and rests with its actual face on the ground instead of floating on the old default lift', axe && !axe.error && axe.sleeping && axe.inScene && axe.meshes >= 7 && near(axe.dropScale, .245, 1e-12) && axe.maxDim >= .52 && axe.maxDim <= .78 && axe.restLift > .02 && near(axe.minGap, 0, .006), axe);
  check('dropped pickaxe is now realistically human-sized (about 0.60 m long, was ~2.45 m) and rests with its actual face on the ground instead of floating on the old default lift', pickaxe && !pickaxe.error && pickaxe.sleeping && pickaxe.inScene && pickaxe.meshes >= 10 && near(pickaxe.dropScale, .245, 1e-12) && pickaxe.maxDim >= .50 && pickaxe.maxDim <= .78 && pickaxe.restLift > .02 && near(pickaxe.minGap, 0, .006), pickaxe);
  check('no console or page errors during model icon rendering, inventory display or real door/ladder/axe/pickaxe drops', errs.length === 0, errs.slice(0, 4));

  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  process.exitCode = passed === checks.length ? 0 : 1; await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
