// Flat-surface deployable previews (Chest, Small Chest, Clay Furnace) must
// always face the player from every side of a slab; R still rotates them in
// 90-degree steps. Real Edge, real frames and R key. Run fresh server:
// SHOT=1 node dbg/task73_deployable_facing.js
'use strict';
const path = require('path');
const puppeteer = require('./virtual_input');
const { grantLegacyKit } = require('./probe_kit');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 2200) : '')); };
  let browser; const errs = [];
  try {
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    await page.goto(`${BASE}/index.html?room=deployface_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.multiplayer.online === true', { timeout: 120000 });
    // Base-game handoff: explicit legacy kit supplies the build_plan; the
    // foundation fixture below is charged 200 Wood, so stage it + sync first.
    await grantLegacyKit(page);
    await page.mouse.click(640, 360); await sleep(650);
    const ev = (fn, ...args) => page.evaluate(fn, ...args);
    const found = await ev(async () => {
      const I = __island, B = I.build;
      I.inventory.slots[22] = { id: 'wood', count: 400 };
      I.multiplayer.syncLoadoutNow(true);
      await new Promise((r) => setTimeout(r, 250));
      B.exitBuild(); B.clearAll(); const p = I.player.pos;
      const offsets = [];
      for (let r = 0; r <= 27; r += 3) for (const [ax, az] of [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]]) offsets.push([Math.round((p.x + ax * (r + 3)) / 3) * 3, Math.round((p.z + az * (r + 3)) / 3) * 3]);
      offsets.unshift([Math.round(p.x / 3) * 3, Math.round(p.z / 3) * 3]);
      const seen = new Set();
      for (const [x, z] of offsets) {
        if (seen.has(x + ',' + z)) continue; seen.add(x + ',' + z);
        const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x, z, yaw: 0 });
        if (f.ok) return { x: f.piece.x, z: f.piece.z, top: f.piece.maxY, id: f.piece.id };
      }
      return null;
    });
    if (!found) throw new Error('no clear foundation for facing probe');
    await ev(() => { document.getElementById('overlay').style.display = 'none'; __island.setDayTime(0.30); __island.inventory.setLocked(true); });

    const kinds = ['chest', 'small_chest', 'furnace'];
    const angles = [0, Math.PI / 2, Math.PI, 3 * Math.PI / 2, Math.PI / 4, 3 * Math.PI / 4, 5 * Math.PI / 4, 7 * Math.PI / 4];
    const measure = () => ev(() => {
      const I = __island, p = I.deploy.preview, g = I.deploy.ghost, pos = I.player.pos;
      if (!p || !g) return { missing: true, preview: p, ghost: !!g, held: I.deploy.held(), q: I.deploy.rotationQuarter, pos: pos.toArray() };
      const want = Math.atan2(pos.x - p.x, pos.z - p.z);
      const face = new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(0, g.rotation.y, 0));
      const len = Math.hypot(pos.x - p.x, pos.z - p.z) || 1, toP = [(pos.x - p.x) / len, (pos.z - p.z) / len];
      return { type: p.type, valid: p.valid, reason: p.reason || null, x: p.x, z: p.z, base: p.base, yaw: p.yaw, want, yawError: Math.atan2(Math.sin(p.yaw - want), Math.cos(p.yaw - want)), faceDot: face.x * toP[0] + face.z * toP[1], face: [face.x, face.z], toPlayer: toP, ghostYaw: g.rotation.y, ghostYawError: Math.atan2(Math.sin(g.rotation.y - want), Math.cos(g.rotation.y - want)), ghostKind: I.deploy.ghostKind, ghostVisible: I.deploy.ghostVisible, ghostPos: g.position.toArray(), q: I.deploy.rotationQuarter, pvq: p.rotationQuarter, held: I.deploy.held(), vm: I.vm, pos: pos.toArray(), playerYaw: I.yaw, playerPitch: I.pitch, rotationStep: I.deploy.placementConfig.rotationStep };
    });
    async function hold(kind, angle) {
      await ev(async ({ kind, angle, f }) => {
        const I = __island;
        while (I.deploy.rotationQuarter !== 0) I.deploy.rotate();
        I.inventory.slots[24] = { id: kind, count: 10 }; renderSlots(); I.inventory.selectHotbar(0);
        const r = 2.15, px = f.x + Math.sin(angle) * r, pz = f.z + Math.cos(angle) * r;
        I.warp(px, pz); I.player.vel.set(0, 0, 0); I.tick(0.001);
        I.setYaw(angle); I.setPitch(Math.atan2((f.top + 0.012) - I.camera.position.y, r)); I.tick(0.001);
      }, { kind, angle, f: found });
      await sleep(170);
      await ev(() => __island.deploy.update(0));
      return measure();
    }
    const all = [];
    for (const kind of kinds) {
      for (const angle of angles) {
        const s = await hold(kind, angle);
        all.push({ kind, angle, ...s });
      }
    }
    for (const kind of kinds) {
      const rows = all.filter((s) => s.kind === kind);
      check(`${kind} preview is valid and faces the player from all 8 sides of the slab (every 45°, including all four known world axes): ghost-forward dot toward-player = 1`, rows.length === 8 && rows.every((s) => s.type === kind && s.valid === true && s.held === kind && s.vm === kind && s.ghostVisible && s.ghostKind === kind && s.q === 0 && s.pvq === 0 && Math.abs(s.yawError) < 1e-6 && Math.abs(s.ghostYawError) < 1e-6 && Math.abs(s.faceDot - 1) < 1e-6 && s.yaw === s.ghostYaw), rows.map((s) => ({ deg: Math.round(s.angle * 180 / Math.PI), valid: s.valid, yaw: s.yaw === undefined ? null : +s.yaw.toFixed(4), want: s.want === undefined ? null : +s.want.toFixed(4), dot: s.faceDot === undefined ? null : +s.faceDot.toFixed(6) })));
      const distinct = new Set(rows.filter((s) => s.yaw !== undefined).map((s) => Math.round(wrap(s.yaw) * 1000) / 1000));
      check(`${kind} previews really turn with the player instead of using one world-fixed default: the 8 surrounding sides produce 8 distinct default yaws matching each player-bearing vector`, distinct.size === 8 && rows.every((s) => { const e = Math.abs(wrap(s.yaw - s.angle)); return e < 0.03 || Math.abs(e - 2 * Math.PI) < 0.03; }), [...distinct].sort((a, b) => a - b));
    }
    if (process.env.SHOT) {
      for (const [kind, angle, file] of [['chest', Math.PI / 2, 'task73_chest_facing_player.png'], ['small_chest', Math.PI / 2, 'task73_small_chest_facing_player.png'], ['furnace', -Math.PI / 2, 'task73_furnace_facing_player.png']]) {
        const s = await hold(kind, angle); await sleep(200); await page.screenshot({ path: path.join(__dirname, file) });
      }
    }
    // ---------- R rotates the player-facing preview by exactly 90° steps ----------
    const rotations = {};
    for (const kind of kinds) {
      const base = await hold(kind, Math.PI / 2);
      const turns = [];
      for (let k = 1; k <= 4; k++) { await page.keyboard.press('KeyR'); await sleep(100); await ev(() => __island.deploy.update(0)); const s = await measure(); turns.push({ q: s.q, pvq: s.pvq, yaw: s.yaw, ghostYaw: s.ghostYaw, faceDot: s.faceDot }); }
      rotations[kind] = { base: base.yaw, baseDot: base.faceDot, turns };
    }
    check('real R key rotates each player-facing preview by 90° per press, updates preview and ghost together, and cycles four presses exactly back to facing the player', kinds.every((kind) => { const r = rotations[kind], t = r.turns; return r.baseDot > 0.9999 && t.map((s) => s.q).join() === '1,2,3,0' && t.every((s) => s.pvq === s.q && s.q >= 0) && t.every((s, i) => Math.abs(wrap(s.yaw - (i === 0 ? r.base : t[i - 1].yaw) - Math.PI / 2)) < 1e-5 && Math.abs(s.yaw - s.ghostYaw) < 1e-9) && Math.abs(wrap(t[3].yaw - r.base)) < 1e-5 && Math.abs(t[0].faceDot) < 1e-5 && t[1].faceDot < -0.9999 && Math.abs(t[2].faceDot) < 1e-5; }), rotations);
    // Placing after R commits exactly the displayed facing rotation, not an old world-aligned angle.
    await hold('chest', Math.PI / 2); await page.keyboard.press('KeyR'); await sleep(100); await ev(() => __island.deploy.update(0)); const rotated = await measure();
    const placeResult = await ev(() => { const I = __island; const before = I.deploy.chests.length; const ok = I.deploy.place(); const last = I.deploy.chests[I.deploy.chests.length - 1]; return { ok, before, after: I.deploy.chests.length, yaw: last && last.yaw, groupYaw: last && last.group.rotation.y, face: last ? new THREE.Vector3(0, 0, 1).applyEuler(new THREE.Euler(0, last.group.rotation.y, 0)).toArray() : null, type: last && last.type }; });
    check('the actual placed Chest record and Three.js group use that rotated player-facing yaw (R-facing 90° + another R = 180°, the chest back faces the player as requested)', placeResult.ok && placeResult.type === 'chest' && placeResult.after === placeResult.before + 1 && Math.abs(wrap(rotated.yaw - rotated.want - Math.PI / 2)) < 1e-5 && Math.abs(placeResult.yaw - rotated.yaw) < 1e-9 && Math.abs(placeResult.groupYaw - rotated.yaw) < 1e-9 && placeResult.face[2] < -0.9999, { preview: { want: rotated.want, yaw: rotated.yaw, ghostYaw: rotated.ghostYaw, q: rotated.q }, placeResult });
    check('no page or console errors during facing, R rotation and placement checks', errs.length === 0, errs.slice(0, 6));
  } catch (e) { console.error('FATAL', e); checks.push(false); }
  if (browser) await browser.close();
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length); process.exitCode = passed === checks.length ? 0 : 1;
})();
