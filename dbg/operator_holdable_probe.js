// Deterministic per-item grip inspection harness.
// Pauses the game loop, selects each holdable item, renders deterministic FP and
// third-person views, and writes screenshots under dbg/operator_holdable_shots/.
// Run: node dbg/operator_holdable_probe.js [id|all]
const fs = require('fs');
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const OUT = path.join(__dirname, 'operator_holdable_shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DEFAULT_IDS = ['rifle', 'uzi', 'axe', 'pickaxe', 'bow', 'wood', 'stone', 'metal_ore', 'high_quality_metal_ore', 'sulfur_ore', 'build_plan', 'door', 'ladder', 'furnace', 'chest', 'small_chest', 'code_lock', 'arrow', 'rifle_bullets', '9mm_bullets', 'metal', 'high_quality_metal', 'sulfur', 'charcoal', 'gunpowder', 'field_shirt', 'field_jacket', 'cargo_trousers', 'field_boots', 'chest_rig'];
const W = 1280, H = 720;

async function installHarness(page) {
  await page.evaluate(() => {
    const st = document.createElement('style');
    st.textContent = '#overlay,#multiplayer-hud,#hotbar,#vitals,#equip-panel,#inv-title,#inv-upper,#crosshair,#gun-crosshair,#pickup,#drag-ghost{display:none!important}';
    document.head.appendChild(st);
    window.__origRAF = window.requestAnimationFrame;
    window.requestAnimationFrame = () => 0; // freeze the game's animate() loop
    const I = window.__island, T = window.THREE;
    I.scene.add(new T.AmbientLight(0xffffff, 0.95));
    const dl = new T.DirectionalLight(0xfff1dc, 2.3); dl.position.set(4, 8, 5); I.scene.add(dl);
    const dl2 = new T.DirectionalLight(0xbcd4ff, 1.35); dl2.position.set(-4, 5, -3); I.scene.add(dl2);
    window.__gripHarness = {
      select(id, count) {
        const I = window.__island;
        I.inventory.setLocked(true);
        // Keep the local avatar evaluating while we warm the carry blend, so
        // first TP frame after an FP capture is already in the settled pose.
        I.operator.setThirdPerson(true);
        I.inventory.slots[24] = { id, count: count || 10 };
        I.inventory.selectHotbar(0);
        // Finish draw presentation and raise timers deterministically.
        for (let i = 0; i < 50; i++) { updateOperatorLocal(1 / 60); updateViewmodel(1 / 60); }
        for (let i = 0; i < 4; i++) updateOperatorLocal(1 / 60);
        const O = I.operator;
        return { vm: I.vm, viewmodelVisible: !!vmGroup.visible, hasVmMesh: !!vmMesh, viewmodel: O.viewmodel.state, equip: O.equipState, anim: O.avatar ? { ...O.avatar.root.userData.animation } : null };
      },
      fp(id) {
        const I = window.__island, O = I.operator;
        O.setThirdPerson(false);
        camera.position.set(pos.x, pos.y + operatorEyeHeight(), pos.z);
        camera.rotation.set(pitch, headYaw, 0);
        camera.fov = 72; camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
        camera.updateMatrixWorld(true);
        for (let i = 0; i < 3; i++) { updateViewmodel(1 / 60); updateOperatorLocal(1 / 60); }
        I.renderer.autoClear = true;
        I.renderer.render(I.scene, camera);
        if (vmGroup.parent === gunViewCamera) {
          gunViewCamera.aspect = innerWidth / innerHeight; gunViewCamera.updateProjectionMatrix();
          I.renderer.autoClear = false; I.renderer.clearDepth();
          I.renderer.render(gunViewScene, gunViewCamera); I.renderer.autoClear = true;
        }
        return { viewmodel: O.viewmodel.state, visible: O.viewmodel.visible, anim: O.avatar ? { ...O.avatar.root.userData.animation } : null };
      },
      tp(angle) {
        const I = window.__island, O = I.operator, T = window.THREE;
        O.setThirdPerson(true);
        for (let i = 0; i < 4; i++) { updateOperatorLocal(1 / 60); }
        const f = new T.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
        const r = new T.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
        const p = new T.Vector3(pos.x, pos.y, pos.z);
        const target = new T.Vector3(pos.x, pos.y + 1.02, pos.z).addScaledVector(f, 0.12);
        const c = new T.Vector3(pos.x, pos.y + 1.28, pos.z);
        camera.fov = 38; camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
        if (angle === 'frontR') { c.addScaledVector(f, 2.65).addScaledVector(r, 0.95).add(new T.Vector3(0, 0.18, 0)); }
        else if (angle === 'frontL') { c.addScaledVector(f, 2.65).addScaledVector(r, -0.95).add(new T.Vector3(0, 0.18, 0)); }
        else if (angle === 'sideR') { c.addScaledVector(r, 2.85).addScaledVector(f, 0.45).add(new T.Vector3(0, 0.12, 0)); }
        else if (angle === 'sideL') { c.addScaledVector(r, -2.85).addScaledVector(f, 0.45).add(new T.Vector3(0, 0.12, 0)); }
        else if (angle === 'back') { c.addScaledVector(f, -2.6).addScaledVector(r, 0.62).add(new T.Vector3(0, 0.5, 0)); }
        else if (angle === 'top') { c.addScaledVector(f, 0.6).addScaledVector(r, 0.5).add(new T.Vector3(0, 2.4, 0)); target.y += 0.2; }
        camera.position.copy(c); camera.lookAt(target); camera.updateMatrixWorld(true);
        I.renderer.autoClear = true; I.renderer.render(I.scene, camera);
        const A = O.avatar;
        return { anim: A ? { ...A.root.userData.animation } : null, held: A ? A._heldId : null, heldHidden: A && A._heldId && A._opProps && A._opProps[A._heldId] ? !A._opProps[A._heldId].visible : null, propNames: A && A._opProps ? Object.keys(A._opProps).filter(k => A._opProps[k].visible) : [] };
      },
      forceAction(cls, t) {
        const I = window.__island;
        OP_CHAR_SHOT.active = false;
        // Clear every other action source: the game loop is frozen, so a
        // previous forced swing/reload would otherwise bleed into this pose.
        swingT = -1; swingTool = null;
        BOW.drawing = false; BOW.drawT = 0; BOW.ready = false; BOW.returnT = 0; BOW.rmbHeld = false;
        GUN.reloading.rifle = null; GUN.reloading.uzi = null;
        if (cls === 'reload') {
          GUN.reloading[vmId] = { weapon: vmId, startedAt: performance.now(), durationMs: 1000, remainingMs: 1000 * (1 - t), progress: t };
        } else if (cls === 'swing') {
          swingT = t; swingTool = vmId;
        } else if (cls === 'bowdraw') {
          BOW.drawing = true; BOW.drawT = t * BOW.drawTime; BOW.ready = t >= 1; BOW.returnT = 0; BOW.rmbHeld = true;
        } else if (cls === 'bowrelease') {
          BOW.drawing = false; BOW.drawT = 0; BOW.ready = false; BOW.returnT = 1 - t;
        } else if (cls === 'fire') {
          GUN.lastShotAt = performance.now(); GUN.lastWeapon = vmId; GUN.stats.shots++;
        }
      }
    };
  });
  await sleep(150); // let an already-scheduled game frame call the patched rAF and stop
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const only = process.argv.slice(2).filter(a => a !== 'all');
  const ids = only.length ? only : DEFAULT_IDS;
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 600000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage', '--disable-background-timer-throttling'] });
  const page = await browser.newPage(); await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
  const errs = [];
  page.on('pageerror', (e) => { errs.push(e.message); console.log('PAGEERROR', e.message); });
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) { errs.push(m.text()); console.log('CONSOLE', m.text()); } });
  await page.goto(`${BASE}/index.html?room=grip_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.operator && window.__island.guns', { timeout: 120000 });
  await sleep(600);
  await installHarness(page);
  const manifest = {};
  for (const id of ids) {
    const info = await page.evaluate((id) => window.__gripHarness.select(id), id);
    await sleep(30);
    const fp = await page.evaluate((id) => window.__gripHarness.fp(id), id);
    await sleep(60);
    await page.screenshot({ path: path.join(OUT, id + '_fp.png'), type: 'png' });
    const tp = {};
    for (const angle of ['frontR', 'frontL', 'sideR', 'back']) {
      tp[angle] = await page.evaluate((angle) => window.__gripHarness.tp(angle), angle);
      await sleep(50);
      await page.screenshot({ path: path.join(OUT, id + '_tp_' + angle + '.png'), type: 'png' });
    }
    manifest[id] = { info, fp, tp };
    console.log('CAPTURED', id, JSON.stringify({ vm: info.vm, viewmodelVisible: info.viewmodelVisible, hasVmMesh: info.hasVmMesh, viewClip: fp.viewmodel && fp.viewmodel.clip, viewAction: fp.viewmodel && fp.viewmodel.action, viewmodelVisible: fp.visible, worldHeld: tp.sideR.held, worldPropVisible: tp.sideR.propNames }).slice(0, 500));
  }
  if (process.env.GRIP_ACTIONS) {
    const actions = [
      ['rifle', 'reload', 0.52, ['fp', 'sideR', 'frontR']], ['rifle', 'fire', 0.35, ['fp']], ['uzi', 'reload', 0.5, ['fp', 'sideR']],
      ['axe', 'swing', 0.30, ['fp', 'sideR', 'frontR']], ['pickaxe', 'swing', 0.60, ['fp', 'sideR']],
      ['bow', 'bowdraw', 0.55, ['fp', 'sideR', 'frontR']], ['bow', 'bowdraw', 1.0, ['fp', 'sideR', 'frontR']], ['bow', 'bowrelease', 0.45, ['fp', 'sideR']],
    ];
    for (const [id, cls, t, views] of actions) {
      await page.evaluate((id) => window.__gripHarness.select(id), id);
      await page.evaluate(({ cls, t }) => window.__gripHarness.forceAction(cls, t), { cls, t });
      for (const view of views) {
        let detail = null;
        if (view === 'fp') detail = await page.evaluate((id) => window.__gripHarness.fp(id), id);
        else await page.evaluate((view) => window.__gripHarness.tp(view), view);
        if (detail && detail.viewmodel) console.log('ACTIONVIEW', id, cls, t, view, 'clip', detail.viewmodel.clip, 'action', detail.viewmodel.action);
        await sleep(60);
        await page.screenshot({ path: path.join(OUT, id + '_act_' + cls + '_' + Math.round(t * 100) + '_' + view + '.png'), type: 'png' });
      }
      console.log('ACTION', id, cls, t, views.join(','));
    }
    // Leave game timers in a clean state before shutdown is irrelevant (browser closes).
  }
  fs.writeFileSync(path.join(OUT, only.length ? 'manifest_partial.json' : 'manifest.json'), JSON.stringify({ ids, manifest, errs }, null, 1));
  console.log('DONE', ids.length, 'items; errors', errs.length);
  await browser.close();
})();
