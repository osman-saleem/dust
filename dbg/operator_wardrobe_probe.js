// Operator wardrobe + local rig/input probe.
// Run: SHOT=1 node dbg/operator_wardrobe_probe.js
const fs = require('fs');
const path = require('path');
const puppeteer = require('./virtual_input');
const { grantLegacyKit } = require('./probe_kit');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const OUT = path.join(__dirname, 'operator_wardrobe_shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const checks = [];
  const check = (name, ok, detail) => { checks.push({ name, ok: !!ok }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1600) : '')); };

  // ---- server persistence / sanitising unit ----
  const { Room } = require('../server.js');
  const room = new Room('op-wardrobe-unit');
  const msgs = [];
  const c = { id: 'user1', name: 'U1', color: '#9dd8ff', player: { id: 'user1', name: 'U1', color: '#9dd8ff', ready: false }, send: (o) => msgs.push(o) };
  room.join(c);
  const welcome = msgs.find((m) => m.t === 'welcome');
  check('new profile welcome has empty equipment', welcome && welcome.you && JSON.stringify(welcome.you.equipment) === '{}');
  room.handleOp(c, { op: 'player:loadout', equipment: { shirt: 'field_shirt', jacket: 'field_jacket', trousers: 'cargo_trousers', boots: 'field_boots', rig: 'chest_rig' } });
  check('server stores full valid equipment', JSON.stringify(c.profile.equipment) === JSON.stringify({ shirt: 'field_shirt', jacket: 'field_jacket', trousers: 'cargo_trousers', boots: 'field_boots', rig: 'chest_rig' }), c.profile.equipment);
  room.handleOp(c, { op: 'player:loadout', equipment: { shirt: 'uzi', jacket: 'field_shirt', rig: 'evil"><x>', extra: 'nope' } });
  check('server rejects wrong-slot/bogus garments', JSON.stringify(c.profile.equipment) === '{}', c.profile.equipment);
  const observerMsgs = [];
  const observer = { id: 'user2', name: 'U2', color: '#9dd8ff', player: { id: 'user2', name: 'U2', color: '#9dd8ff', ready: false }, send: (o) => observerMsgs.push(o) };
  room.join(observer);
  msgs.length = 0;
  room.handleOp(c, { op: 'player:loadout', equipment: { jacket: 'field_jacket' } });
  room.handleOp(c, { op: 'player:state', state: { x: 3, z: 4, crouching: true, crouchBlend: 0.7, vx: 1.2, vz: -2.5, anim: { action: 'reload_rifle', t: 0.5, weight: 1 }, equipment: { shirt: 'field_shirt' } } });
  const st = observerMsgs.find((m) => m.t === 'player:state' && m.state && m.state.id === 'user1');
  check('server syncs crouch/velocity/animation/equipment in player state', !!(st && st.state.crouching === true && Math.abs(st.state.crouchBlend - 0.7) < 1e-6 && st.state.vx === 1.2 && st.state.vz === -2.5 && st.state.anim && st.state.anim.action === 'reload_rifle' && st.state.equipment.jacket === 'field_jacket'), st && { crouching: st.state.crouching, anim: st.state.anim, eq: st.state.equipment });
  room.handleOp(c, { op: 'player:loadout', equipment: { shirt: 'field_shirt', trousers: 'cargo_trousers' } });
  const snap = room.exportState();
  const room2 = new Room('op-wardrobe-unit-restore');
  const okRestore = room2.restoreState(snap);
  const pr2 = [...room2.profiles.values()][0];
  check('server snapshot/restore keeps equipment', okRestore && pr2 && JSON.stringify(pr2.equipment) === JSON.stringify({ shirt: 'field_shirt', trousers: 'cargo_trousers' }), pr2 && pr2.equipment);
  room.handleOp(c, { op: 'player:respawn' });
  check('respawn clears equipment and action state', JSON.stringify(c.profile.equipment) === '{}' && JSON.stringify(c.player.equipment) === '{}' && c.player.crouching === false && c.player.anim === null, { eq: c.player.equipment, crouching: c.player.crouching, anim: c.player.anim });
  clearInterval(room.timer); clearInterval(room2.timer);

  // ---- browser: DOM drag/drop, visuals, crouch, draw/holster ----
  const roomName = 'opwardrobe_' + Date.now() + '_' + Math.floor(Math.random() * 1e4);
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => errors.push('PAGEERROR ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) errors.push(m.text()); });
  async function load() {
    await page.goto(`${BASE}/index.html?room=${roomName}&name=WardrobeProbe`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.operator', { timeout: 120000 });
    await page.waitForFunction('window.__island.multiplayer && window.__island.multiplayer.online === true', { timeout: 30000 }).catch(() => {});
    await sleep(500);
  }
  await load();
  // Base-game handoff: a fresh join is Rock+Torch only. Restore the historical
  // starter kit (which carried the five unequipped wardrobe garments in upper
  // slots 9..13) as an EXPLICIT fixture for the drag-to-equip flow below.
  await grantLegacyKit(page);
  const center = async (sel) => page.evaluate((sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, visible: r.width > 0 && r.height > 0 }; }, sel);
  async function drag(selA, selB) {
    const a = await center(selA), b = await center(selB); if (!a || !b || !a.visible || !b.visible) return false;
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 }); await page.mouse.move(b.x, b.y, { steps: 4 }); await page.mouse.up(); await sleep(120); return true;
  }
  let init = await page.evaluate(() => ({ eq: window.__island.operator.equipment, slots: window.__island.inventory.slots.map(s => s && s.id), types: ['field_shirt','field_jacket','cargo_trousers','field_boots','chest_rig'].map(id => [id, !!window.__island.items[id], window.__island.items[id] && window.__island.items[id].iconUrl]), panel: !!document.getElementById('equip-panel'), panelVisible: getComputedStyle(document.getElementById('equip-panel')).display }));
  check('fresh character starts with zero worn clothes and unequipped starter garments', Object.keys(init.eq).length === 0 && ['field_shirt','field_jacket','cargo_trousers','field_boots','chest_rig'].every((id) => init.slots.includes(id)) && init.types.every(t => t[1]), init);
  check('equipment paper-doll exists and is hidden until inventory opens', init.panel && init.panelVisible === 'none', init.panelVisible);
  await page.evaluate(() => { window.__island.inventory.toggle(true, false); }); await sleep(300);
  const visible = await page.evaluate(() => ({ inv: window.__island.inventory.open, panel: getComputedStyle(document.getElementById('equip-panel')).display, slots: document.querySelectorAll('.equip-slot').length }));
  check('opening inventory shows equipment panel with five slots', visible.inv && visible.panel !== 'none' && visible.slots === 5, visible);
  const pairs = [['shirt', 9], ['jacket', 10], ['trousers', 11], ['boots', 12], ['rig', 13]];
  for (const [slot, idx] of pairs) {
    const okDrag = await drag(`[data-slot="${idx}"]`, `[data-equip-slot="${slot}"]`);
    const eq = await page.evaluate(() => window.__island.operator.equipment);
    check(`drag field garment into ${slot} equips it`, okDrag && !!eq[slot], eq);
  }
  const full = await page.evaluate(() => {
    const I = window.__island, A = I.operator.avatar;
    const get = (part) => (A.parts[part] || []).every(m => m.visible);
    return { eq: I.operator.equipment, worn: document.querySelectorAll('.equip-slot.worn').length, inv: I.inventory.slots.slice(0, 24).map(s => s && s.id), cover: { shirt: get('Outfit_Shirt'), jacket: get('Outfit_Jacket'), trousers: get('Outfit_Trousers'), boots: get('Outfit_Boots'), rig: get('Outfit_ChestRig'), bodyTorso: get('Body_Torso'), bodyArms: get('Body_Arms'), bodyLegs: get('Body_Legs'), feet: get('Body_Feet'), underwear: get('Underwear') } };
  });
  check('all five clothing layers equipped; starter slots emptied; avatar coverage switches correctly', Object.keys(full.eq).length === 5 && full.worn === 5 && full.cover.shirt && full.cover.jacket && full.cover.trousers && full.cover.boots && full.cover.rig && !full.cover.bodyTorso && !full.cover.bodyArms && !full.cover.bodyLegs && !full.cover.feet && !full.cover.underwear && !full.inv.slice(9, 14).some(Boolean), full);
  await page.screenshot({ path: path.join(OUT, 'wardrobe_full_open.png'), type: 'png' });
  // click worn jacket to unequip
  const jc = await center('[data-equip-slot="jacket"]'); await page.mouse.click(jc.x, jc.y); await sleep(200);
  const afterClick = await page.evaluate(() => { const I = window.__island, A = I.operator.avatar; return { eq: I.operator.equipment, jacketIndex: I.inventory.slots.findIndex(s => s && s.id === 'field_jacket'), jacketShown: (A.parts.Outfit_Jacket || []).some(m => m.visible), armsShown: (A.parts.Body_Arms || []).some(m => m.visible) }; });
  check('clicking a worn slot removes garment back to inventory and reveals bare arms', !afterClick.eq.jacket && afterClick.jacketIndex >= 0 && !afterClick.jacketShown && afterClick.armsShown, afterClick);
  // re-equip via drag from wherever the jacket landed
  await drag(`[data-slot="${afterClick.jacketIndex}"]`, '[data-equip-slot="jacket"]');
  const reEq = await page.evaluate(() => window.__island.operator.equipment);
  check('dragging displaced garment back re-equips it', reEq.jacket === 'field_jacket', reEq);
  await page.screenshot({ path: path.join(OUT, 'wardrobe_reequipped.png'), type: 'png' });

  // close inv and simulate crouch/sprint/jump with deterministic ticks
  const sim = await page.evaluate(() => {
    const I = window.__island; I.inventory.toggle(false, false); I.keys = I.keys; // same object
    for (const k of ['KeyW','KeyC','ShiftLeft','Space']) I.keys[k] = false;
    const step = (n, extra) => { for (const k in extra || {}) I.keys[k] = extra[k]; for (let i = 0; i < n; i++) I.tick(1 / 60); if (typeof updateOperatorLocal === 'function') updateOperatorLocal(1 / 60); };
    const h = () => Math.hypot(I.player.vel.x, I.player.vel.z);
    I.warp(I.player.pos.x, I.player.pos.z); step(40, { KeyW: true }); const walkSpeed = h();
    step(55, { ShiftLeft: true }); const sprintSpeed = h();
    step(70, { KeyC: true }); const crouchSprintSeg = { crouch: I.player.crouching, blend: I.player.crouchBlend, speed: h(), eye: camera.position.y - I.player.pos.y };
    I.operator.setThirdPerson(true); step(15); const crouchSeg = { crouch: I.player.crouching, blend: I.player.crouchBlend, speed: h(), anim: { ...I.operator.avatar.root.userData.animation }, eye: 1.7 - (1.7 - 1.12) * I.player.crouchBlend };
    step(60, { KeyC: false, ShiftLeft: false, KeyW: false }); const standIdle = { crouch: I.player.crouching, blend: I.player.crouchBlend, anim: I.operator.avatar.root.userData.animation };
    I.operator.setThirdPerson(false);
    return { walkSpeed, sprintSpeed, crouchSprintSeg, crouchSeg, standIdle: { ...standIdle, anim: { ...standIdle.anim } }, onGround: I.onGround };
  });
  console.log('SIM', JSON.stringify(sim));
  check('walk and sprint speeds stay at the existing tuned values', Math.abs(sim.walkSpeed - 3.64) < 0.05 && Math.abs(sim.sprintSpeed - 5.824) < 0.08, { walk: sim.walkSpeed, sprint: sim.sprintSpeed });
  check('holding C slows to crouch speed, blocks sprint, lowers eye height and blends the crouch pose', sim.crouchSeg.crouch && sim.crouchSeg.blend > 0.95 && Math.abs(sim.crouchSeg.speed - 1.75) < 0.06 && sim.crouchSeg.eye < 1.2 && sim.crouchSeg.anim.loco === 'crouch_walk_f' && sim.crouchSeg.anim.crouching === true, sim.crouchSeg);
  check('releasing C stands back up to idle blend', !sim.standIdle.crouch && sim.standIdle.blend < 0.05 && sim.standIdle.anim.loco === 'idle', sim.standIdle);

  // draw/holster presentation and third-person preview
  const anim = await page.evaluate(() => {
    const I = window.__island, T = window.THREE;
    I.operator.setThirdPerson(true);
    I.inventory.slots[24] = { id: 'rifle', count: 1 }; I.inventory.selectHotbar(0);
    for (let i = 0; i < 3; i++) updateOperatorLocal(1 / 60);
    const during = { ...I.operator.equipState, anim: { ...I.operator.avatar.root.userData.animation } };
    for (let i = 0; i < 40; i++) updateOperatorLocal(1 / 60);
    const after = { ...I.operator.equipState, anim: { ...I.operator.avatar.root.userData.animation }, tp: I.operator.thirdPerson, rootVisible: I.operator.avatar.root.visible, held: I.operator.avatar._heldId, propVisible: !!(I.operator.avatar._opProps.rifle && I.operator.avatar._opProps.rifle.visible), viewModelHidden: !vmGroup.visible };
    I.operator.setThirdPerson(false);
    return { during, after };
  });
  console.log('ANIM', JSON.stringify(anim));
  check('selecting rifle starts draw_rifle then settles into carry_rifle', anim.during.active && anim.during.kind === 'rifle' && anim.during.anim.action === 'draw_rifle' && !anim.after.active && anim.after.anim.carry === 'rifle' && anim.after.anim.action === null, anim);
  check('third-person preview shows the local avatar with a visible held rifle and hides the first-person viewmodel', anim.after.tp && anim.after.rootVisible && anim.after.held === 'rifle' && anim.after.propVisible && anim.after.viewModelHidden, anim.after);
  await page.evaluate(() => { const I = window.__island; I.operator.setThirdPerson(true); I.operator.apply({ shirt: 'field_shirt', jacket: 'field_jacket', trousers: 'cargo_trousers', boots: 'field_boots', rig: 'chest_rig' }); });
  await sleep(1200); await page.screenshot({ path: path.join(OUT, 'third_person_rifle.png'), type: 'png' });
  check('no browser page errors through wardrobe/rig interactions', errors.length === 0, errors.slice(0, 6));

  // reload same profile -> persisted equipment comes back from server
  await page.evaluate(() => { window.__island.operator.setThirdPerson(false); });
  await sleep(1600);
  await load();
  await page.waitForFunction(() => Object.keys(window.__island.operator.equipment).length === 5, { timeout: 15000 }).catch(() => {});
  const persisted = await page.evaluate(() => ({ eq: window.__island.operator.equipment, uiWorn: document.querySelectorAll('.equip-slot.worn').length, avatar: !!(window.__island.operator.avatar && window.__island.operator.avatar.parts.Outfit_Jacket && window.__island.operator.avatar.parts.Outfit_Jacket[0].visible) }));
  check('equipment persists across a profile reconnect and restores UI/avatar', Object.keys(persisted.eq).length === 5 && persisted.uiWorn === 5, persisted);
  const respawned = await page.evaluate(() => {
    const I = window.__island; I.damagePlayer(999, 'probe'); I.respawnPlayer();
    const A = I.operator.avatar;
    return { eq: I.operator.equipment, worn: document.querySelectorAll('.equip-slot.worn').length, torsoShown: (A.parts.Body_Torso || []).some(m => m.visible), legsShown: (A.parts.Body_Legs || []).some(m => m.visible),
      resSlots: I.inventory.slots.map((s) => s ? s.id + 'x' + s.count : null).filter(Boolean), selected: I.inventory.selected, vm: I.vm };
  });
  // Base-game handoff: a respawn is a fresh character = EXACTLY Rock+Torch
  // (no wardrobe garments in the pack any more); equipment is stripped.
  check('respawn strips all equipped clothes, shows the bare body again and restores the new Rock+Torch starter kit (no starter garments in the pack)', Object.keys(respawned.eq).length === 0 && respawned.worn === 0 && respawned.torsoShown && respawned.legsShown && respawned.resSlots.join(',') === 'rockx1,torchx1' && respawned.selected === 0 && respawned.vm === 'rock', respawned);

  const failed = checks.filter((c) => !c.ok);
  console.log(`RESULT ${checks.length - failed.length}/${checks.length} passed`);
  if (failed.length) console.log('FAILED', failed.map(f => f.name));
  await browser.close();
  process.exit(failed.length ? 1 : 0);
})();
