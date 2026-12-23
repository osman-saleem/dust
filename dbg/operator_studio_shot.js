// Render a few operator rig studio states to PNG and print animation diagnostics.
const fs = require('fs');
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const OUT = path.join(__dirname, 'operator_rig_shots');
fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage();
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('CONSOLE', m.type(), m.text()); });
  page.on('pageerror', (e) => console.log('PAGEERROR', e.message));
  await page.goto(`${BASE}/operator-studio.html?w=900&h=1000`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.operatorStudioReady === true', { timeout: 120000 });
  const shots = [
    ['01_full_idle', { equip: 'full', state: { moving: false, sprinting: false, crouching: false, onGround: true, speed: 0, carryKey: 'unarmed', action: null }, reset: true, advance: 0.6, camera: [-1.55, 1.6, -3.75, 0, 0.98, 0, 34] }],
    ['02_underwear_idle', { equip: 'none', state: { moving: false, crouching: false, speed: 0, carryKey: 'unarmed', action: null }, reset: true, advance: 0.6, camera: [-1.55, 1.6, -3.75, 0, 0.98, 0, 34] }],
    ['03_partial_shirt', { equip: 'partial', state: { moving: false, crouching: false, speed: 0, carryKey: 'unarmed', action: null }, reset: true, advance: 0.6, camera: [-1.55, 1.6, -3.75, 0, 0.98, 0, 34] }],
    ['04_walk_rifle_a', { equip: 'full', state: { moving: true, speed: 3.64, sprinting: false, crouching: false, onGround: true, velocity: { x: 0, z: -3.64 }, carryKey: 'rifle', action: null }, reset: true, advance: 0.16, camera: [-1.9, 1.55, -3.6, 0, 0.98, 0, 34] }],
    ['05_sprint', { equip: 'full', state: { moving: true, speed: 5.824, sprinting: true, crouching: false, onGround: true, velocity: { x: 0, z: -5.824 }, carryKey: 'unarmed', action: null }, reset: true, advance: 0.12, camera: [-1.9, 1.55, -3.6, 0, 0.98, 0, 34] }],
    ['06_crouch_idle', { equip: 'full', state: { moving: false, speed: 0, sprinting: false, crouching: true, onGround: true, carryKey: 'rifle', action: null }, reset: true, advance: 0.5, camera: [-1.9, 1.5, -3.4, 0, 0.78, 0, 34] }],
    ['07_reload_rifle', { equip: 'full', state: { moving: false, speed: 0, crouching: false, onGround: true, carryKey: 'rifle', action: { name: 'reload_rifle', t: 0.42, weight: 1 } }, reset: true, advance: 0.0, camera: [-1.3, 1.55, -2.35, 0, 1.1, 0, 34] }],
    ['08_swing_tool', { equip: 'full', state: { moving: false, speed: 0, crouching: false, onGround: true, carryKey: 'tool', action: { name: 'swing_tool', t: 0.56, weight: 1 } }, reset: true, advance: 0.0, camera: [-1.55, 1.6, -3.2, 0, 1.0, 0, 34] }],
    ['09_bow_draw', { equip: 'full', state: { moving: false, speed: 0, crouching: false, onGround: true, carryKey: 'bow', action: { name: 'bow_draw', t: 1.0, weight: 1 } }, reset: true, advance: 0.0, camera: [-1.7, 1.6, -3.45, 0, 1.05, 0, 34] }],
    ['10_jump_air', { equip: 'full', state: { moving: false, speed: 0, crouching: false, onGround: false, carryKey: 'unarmed', action: null }, reset: true, advance: 0.34, camera: [-1.7, 1.6, -3.6, 0, 0.98, 0, 34] }],
  ];
  for (const [name, s] of shots) {
    const info = await page.evaluate(async (s) => {
      const S = window.operatorStudio;
      if (s.reset) { S.resetAnim(); }
      S.setEquipment(s.equip);
      S.setState(s.state);
      S.advance(s.advance == null ? 0 : s.advance);
      S.setCamera(...s.camera);
      return { anim: S.actor.root.userData.animation, bones: S.actor.boneCount, visibleParts: Object.fromEntries(Object.entries(S.actor.parts).map(([k, a]) => [k, a[0].visible])) };
    }, s);
    console.log(name, JSON.stringify(info).slice(0, 400));
    await page.screenshot({ path: path.join(OUT, name + '.png'), type: 'png' });
  }
  await browser.close();
})();
