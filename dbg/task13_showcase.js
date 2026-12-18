// Visual showcase for the shared-world avatars. Run:
//   node dbg/task13_showcase.js
// It opens two real clients in a private room, places one in front of the
// other, and saves idle / axe-swing / bow-draw screenshots next to this file.
const puppeteer = require('./virtual_input');
const path = require('path');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const room = 'show-' + Date.now();
  const mk = async (name) => {
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    page.on('console', (m) => { if (m.type() === 'error') console.log('ERR', name, m.text()); });
    page.on('pageerror', (e) => console.log('PAGEERR', name, e.message));
    await page.goto(`${BASE}/index.html?room=${room}&name=${name}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.multiplayer && window.__island.multiplayer.online', { timeout: 60000 });
    return page;
  };
  const A = await mk('Rowan'), B = await mk('Moss');
  await A.bringToFront(); await sleep(500);
  const pos = await A.evaluate(async () => {
    const isl = window.__island, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    isl.setDayTime(0.30); isl.setYaw(Math.PI); isl.setPitch(0); isl.inventory.selectHotbar(0); isl.inventory.setLocked(true);
    document.getElementById('overlay').style.display = 'none';
    return { x: isl.player.pos.x, y: isl.player.pos.y, z: isl.player.pos.z };
  });
  await sleep(750);
  const setupB = async () => {
    await B.bringToFront(); await sleep(120);
    return B.evaluate(async (p) => {
      const isl = window.__island, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD']) isl.keys[k] = false;
      for (let i = 24; i < 30; i++) isl.inventory.slots[i] = null;
      isl.inventory.selectHotbar(0); isl.inventory.setLocked(true); document.getElementById('overlay').style.display = 'none';
      isl.setDayTime(0.30); isl.warp(p.x, p.z + 3.1); await sleep(260);
      isl.setYaw(0); isl.setPitch(-0.16); await sleep(900);
      const r = isl.multiplayer.remotePlayers[0];
      return r ? { ready: r.ready, anim: r.animation, pos: [r.x, r.y, r.z], target: r.target, tool: r.model.userData.tool } : null;
    }, pos);
  };
  console.log('IDLE_REMOTE', JSON.stringify(await setupB()));
  await B.screenshot({ path: path.join(__dirname, 'task13_players_idle.png') });

  // Axe swing: start it, wait to just before impact, then show the scene on B.
  await A.bringToFront(); await sleep(250);
  await A.evaluate(async () => { const isl = window.__island; isl.setYaw(Math.PI); isl.inventory.selectHotbar(0); await new Promise((r) => setTimeout(r, 120)); isl.swing(); });
  await A.waitForFunction(() => { const s = window.__island.swingState; return s.t >= 0.50; }, { polling: 'raf', timeout: 1500 }).catch(() => {});
  await A.evaluate(() => window.__island.multiplayer.syncNow());
  await B.bringToFront(); await sleep(350);
  const swing = await B.evaluate(() => { const r = window.__island.multiplayer.remotePlayers[0]; return { anim: r.animation, targetSwing: r.target && r.target.swing, tool: r.model.userData.tool }; });
  console.log('SWING_REMOTE', JSON.stringify(swing));
  await B.screenshot({ path: path.join(__dirname, 'task13_players_swing.png') });

  // Bow draw.
  await A.bringToFront(); await sleep(250);
  await A.evaluate(async () => { const isl = window.__island; isl.bowRelease(); isl.inventory.selectHotbar(2); isl.setYaw(Math.PI); isl.setPitch(0); await new Promise((r) => setTimeout(r, 320)); isl.bowStart(); });
  await sleep(760);
  const adraw = await A.evaluate(() => ({ bow: window.__island.bow, vm: window.__island.vm }));
  await B.bringToFront(); await sleep(500);
  const bow = await B.evaluate(() => { const r = window.__island.multiplayer.remotePlayers[0]; return { anim: r.animation, targetBow: r.target && r.target.bow, tool: r.model.userData.tool, bowVisible: r.model.getObjectByName('held-bow').visible }; });
  console.log('BOW_A', JSON.stringify(adraw), 'BOW_REMOTE', JSON.stringify(bow));
  await B.screenshot({ path: path.join(__dirname, 'task13_players_bow.png') });

  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
