// Two real browser clients: remote operator avatar, equipment, crouch and carry animation sync.
const fs = require('fs');
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const OUT = path.join(__dirname, 'operator_mp_shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const checks = [];
  const check = (name, ok, detail) => { checks.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1400) : '')); };
  const roomName = 'opmp_' + Date.now() + '_' + Math.floor(Math.random() * 1e4);
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const errors = [];
  async function mk(name) {
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    page.on('pageerror', (e) => errors.push(name + ' PAGEERROR ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) errors.push(name + ' ' + m.text()); });
    await page.goto(`${BASE}/index.html?room=${roomName}&name=${name}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.operator && window.__island.multiplayer', { timeout: 120000 });
    await page.waitForFunction('window.__island.multiplayer.online === true', { timeout: 30000 });
    await sleep(500);
    return page;
  }
  const A = await mk('Alice'), B = await mk('Bob');
  await A.bringToFront();
  const remoteAlice = () => B.evaluate(() => {
    const r = window.__island.multiplayer.remotePlayers.find((p) => p.name === 'Alice'); if (!r) return null;
    const av = r.avatar;
    const vis = (part) => (av.parts && av.parts[part]) ? av.parts[part].some((m) => m.visible) : null;
    return { id: r.id, name: r.name, operator: r.operator, model: r.model && r.model.userData.playerModel, anim: { ...(av.root.userData.animation || {}) }, equipment: r.equipment || av.equipment, held: av._heldId, tool: av._tool, jacket: vis('Outfit_Jacket'), torso: vis('Body_Torso'), arms: vis('Body_Arms'), trousers: vis('Outfit_Trousers'), bodyLegs: vis('Body_Legs'), rootVisible: av.root.visible, pos: av.root.position.toArray(), yaw: av.root.rotation.y, propRifle: !!(av._opProps && av._opProps.rifle && av._opProps.rifle.visible) };
  });
  await B.waitForFunction(() => window.__island.multiplayer.remotePlayers.some((p) => p.name === 'Alice'), { timeout: 25000 });
  const base = await remoteAlice();
  check('remote peer is a rigged OperatorCharacter, not a BlockyPlayer', !!base && base.operator === true && base.model === 'operator-rigged-player' && base.id !== undefined, base);
  check('remote avatar starts in bare-body/underwear coverage with no clothes', base.equipment && Object.keys(base.equipment).length === 0 && base.torso === true && base.arms === true && base.bodyLegs === true && base.jacket === false, base);

  // Alice equips clothing and syncs the loadout.
  const eq = { shirt: 'field_shirt', jacket: 'field_jacket', trousers: 'cargo_trousers', boots: 'field_boots', rig: 'chest_rig' };
  await A.evaluate((eq) => { const I = window.__island; I.operator.apply(eq); I.multiplayer.syncLoadoutNow(); I.multiplayer.syncNow(); }, eq);
  await B.bringToFront(); await sleep(1400);
  await B.waitForFunction(() => { const r = window.__island.multiplayer.remotePlayers.find((p) => p.name === 'Alice'); return r && r.avatar && r.avatar.equipment && Object.keys(r.avatar.equipment).length === 5; }, { timeout: 25000 }).catch(() => {});
  await sleep(500);
  const dressed = await remoteAlice();
  check('remote peer receives all five equipped layers and switches coverage', dressed.equipment && Object.keys(dressed.equipment).length === 5 && dressed.jacket && dressed.trousers && dressed.torso === false && dressed.arms === false && dressed.bodyLegs === false, dressed);

  // Alice picks the rifle (sending draw action, then carry animation).
  const animState = await A.evaluate(() => {
    const I = window.__island;
    I.inventory.slots[24] = { id: 'rifle', count: 1 }; I.inventory.selectHotbar(0);
    for (let i = 0; i < 3; i++) updateOperatorLocal(1 / 60);
    const during = { ...I.operator.equipState };
    const sentDuring = (I.multiplayer.syncNow(), true);
    for (let i = 0; i < 40; i++) updateOperatorLocal(1 / 60);
    return { during, after: { ...I.operator.equipState } };
  });
  await B.bringToFront(); await sleep(1200);
  await A.evaluate(() => window.__island.multiplayer.syncNow());
  await sleep(800);
  const rifle = await remoteAlice();
  check('remote peer receives rifle carry state and a visible held rifle prop', rifle.held === 'rifle' && rifle.anim.carry === 'rifle' && rifle.propRifle === true, rifle.anim);
  check('rifle selection enters draw then settles into carry', animState.during.active && animState.during.kind === 'rifle' && animState.after.active === false && animState.after.kind === 'rifle', animState);

  // Alice crouch-walks with W + C; Bob should see crouch_walk and lowered pose state.
  await A.evaluate(() => {
    const I = window.__island; I.warp(I.player.pos.x, I.player.pos.z);
    I.keys['KeyW'] = true; I.keys['KeyC'] = true;
    for (let i = 0; i < 55; i++) { I.tick(1 / 60); updateOperatorLocal(1 / 60); }
    I.multiplayer.syncNow();
  });
  await B.bringToFront(); await sleep(1500);
  const crouched = await remoteAlice();
  check('remote peer receives crouch-walk locomotion and crouching state', crouched.anim.crouching === true && crouched.anim.moving === true && /crouch_walk/.test(crouched.anim.loco || ''), crouched.anim);
  await A.evaluate(() => { const I = window.__island; I.keys['KeyC'] = false; I.keys['KeyW'] = false; for (let i = 0; i < 30; i++) { I.tick(1 / 60); updateOperatorLocal(1 / 60); } I.multiplayer.syncNow(); });
  await sleep(700);

  // Unequip jacket on Alice; remote coverage updates.
  await A.evaluate(() => { const I = window.__island; I.operator.unequip('jacket'); I.multiplayer.syncLoadoutNow(); I.multiplayer.syncNow(); });
  await B.bringToFront(); await sleep(900);
  await B.waitForFunction(() => { const r = window.__island.multiplayer.remotePlayers.find((p) => p.name === 'Alice'); return r && r.avatar && r.avatar.equipment && !r.avatar.equipment.jacket; }, { timeout: 25000 }).catch(() => {});
  await sleep(400);
  const uneq = await remoteAlice();
  check('unequipping jacket on Alice reveals bare arms on Bob and removes jacket mesh', uneq.equipment && !uneq.equipment.jacket && uneq.arms === true && uneq.jacket === false, { eq: uneq.equipment, arms: uneq.arms, jacket: uneq.jacket });

  await A.evaluate(() => { const I = window.__island; I.operator.apply({ shirt: 'field_shirt', jacket: 'field_jacket', trousers: 'cargo_trousers', boots: 'field_boots', rig: 'chest_rig' }); I.operator.setThirdPerson(false); I.multiplayer.syncLoadoutNow(); });
  await sleep(900);
  // Bob looks toward Alice for a useful visual (nice-to-have, not a pass condition).
  await B.evaluate(() => { const I = window.__island, r = I.multiplayer.remotePlayers.find((p) => p.name === 'Alice'); if (r && r.avatar && r.avatar.root) { const d = r.avatar.root.position.clone().sub(I.player.pos); I.setYaw(Math.atan2(-d.x, -d.z)); I.setPitch(-0.08); } const s = document.createElement('style'); s.textContent = '#overlay{display:none!important}#multiplayer-hud{display:none!important}'; document.head.appendChild(s); });
  await sleep(1200);
  await B.screenshot({ path: path.join(OUT, 'bob_sees_alice.png'), type: 'png' });
  // Freeze Bob's loop and render a close side/front orbit of the remote Alice
  // so the actual replicated held rifle and hand placement can be inspected.
  await B.evaluate(() => {
    window.requestAnimationFrame = () => 0;
    const I = window.__island;
    if (I.vmGroup) I.vmGroup.visible = false;
    const st = document.createElement('style'); st.textContent = '#hotbar,#vitals,#inv-title,#inv-upper,#equip-panel,#crosshair,#gun-crosshair,#gun-crosshair i{display:none!important}'; document.head.appendChild(st);
    I.scene.add(new THREE.AmbientLight(0xffffff, 0.75)); const dl = new THREE.DirectionalLight(0xfff1dc, 2.0); dl.position.set(4, 8, 5); I.scene.add(dl);
  });
  await sleep(250);
  for (const angle of ['sideR', 'frontR']) {
    await B.evaluate((angle) => {
      const I = window.__island, T = window.THREE, r = I.multiplayer.remotePlayers.find((p) => p.name === 'Alice');
      const A = r.avatar.root; A.updateMatrixWorld(true);
      const f = new T.Vector3(0, 0, -1).applyQuaternion(A.quaternion); f.y = 0; f.normalize();
      const rr = new T.Vector3(1, 0, 0).applyQuaternion(A.quaternion); rr.y = 0; rr.normalize();
      const p = A.position.clone(), cam = I.camera;
      cam.fov = 34; cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix();
      cam.position.copy(p);
      if (angle === 'sideR') cam.position.addScaledVector(rr, 2.5).addScaledVector(f, 0.25);
      else cam.position.addScaledVector(f, 2.55).addScaledVector(rr, 0.6);
      cam.position.y += 1.28;
      cam.lookAt(p.x + f.x * 0.08, p.y + 1.06, p.z + f.z * 0.08); cam.updateMatrixWorld(true);
      I.renderer.autoClear = true; I.renderer.render(I.scene, cam);
    }, angle);
    await sleep(120);
    await B.screenshot({ path: path.join(OUT, 'bob_sees_alice_' + angle + '.png'), type: 'png' });
  }
  check('no page errors during two-client operator sync', errors.length === 0, errors.slice(0, 5));
  const failed = checks.filter((c) => !c.ok);
  console.log(`RESULT ${checks.length - failed.length}/${checks.length} passed`);
  if (failed.length) console.log('FAILED', failed.map(f => f.name));
  await browser.close();
  process.exit(failed.length ? 1 : 0);
})();
