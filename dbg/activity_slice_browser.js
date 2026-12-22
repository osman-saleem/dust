'use strict';
// Real-Edge check for the temporary Slice A progress command. Types the real
// `/actdemo queue` and `/actstatus` chat commands, observes two bots contending
// for one generated hut door (one short-lived lease at a time), and confirms
// the real replicated bodies finish with the physical chest contents correct.
// Run: node dbg/activity_slice_browser.js
const { createDustServer } = require('../server.js');
const puppeteer = require('../dbg/virtual_input.js');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  let server = null, browser = null;
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + JSON.stringify(detail).slice(0, 5000))); };
  try {
    server = createDustServer({ persistence: false });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const port = server.address().port;
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    const errs = []; page.on('pageerror', (e) => errs.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    const roomName = 'actslice_' + Date.now();
    await page.goto('http://127.0.0.1:' + port + '/index.html?room=' + roomName + '&name=ActivityTester', { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && __island.multiplayer && __island.multiplayer.online === true && __island.chat && __island.build && __island.deploy', { timeout: 90000 });
    await page.evaluate(() => { const o = document.getElementById('overlay'); if (o) o.style.display = 'none'; });
    await page.bringToFront(); await page.mouse.click(640, 360); await sleep(300);
    const room = server.dustRooms.get(roomName);
    async function aimAt(tx, tz, ty) {
      await page.evaluate(async ({ tx, tz, ty }) => {
        const I = __island, gy = ty === undefined ? I.groundAt(tx, tz) : ty, c = I.camera.position, dx = tx - c.x, dy = gy - c.y, dz = tz - c.z;
        I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); I.tick(0.01); I.camera.updateMatrixWorld(true); I.multiplayer.syncNow();
        await new Promise((r) => setTimeout(r, 240));
      }, { tx, tz, ty });
    }
    async function say(text) { await page.keyboard.press('KeyT'); await sleep(180); await page.keyboard.type(text); await sleep(120); await page.keyboard.press('Enter'); }
    async function waitFor(fn, ms, step = 80) { for (let waited = 0; waited < ms; waited += step) { if (await fn()) return true; await sleep(step); } return false; }
    const chatTexts = () => (room.chatLog || []).map((m) => m.text || '').concat((room.messages || []).map((m) => m.text || ''));
    const texts = () => [...chatTexts(), ...(room.chatLog ? room.chatLog.map((m) => m.text || '') : [])];
    await page.evaluate(async () => { const I = __island; I.warp(-221, -127.5); I.tick(0.01); I.multiplayer.syncNow(); await new Promise((r) => setTimeout(r, 300)); });
    await aimAt(-221, -134);
    await say('/actdemo queue');
    const started = await waitFor(() => room._activityDemoRecord && room._activityDemoRecord.bots.length === 2 && room._activityDemoRecord.bots.every((b) => room.agents.get(b.botId)), 10000);
    const record = room._activityDemoRecord || { bots: [] };
    check('B1 real browser chat `/actdemo queue` is accepted with the looked-at ground target, creates a real generated hut and two replicated shared-mode workers',
      started && room.baseBlueprints.length === 1 && room.world.builds.size === 6 && room.world.deployables.size === 3 && room.agents.activities.enabled === true && room.agents.navigation === null && room.agents.bots.size === 2,
      { started, record, bots: room.agents.bots.size, shared: room.agents.activities.enabled, nav: room.agents.navigation, texts: texts().slice(-5) });

    let queuedSeen = false, maxLeases = 0, waitSeen = false, statusText = '', shot = false;
    for (let i = 0; i < 600; i++) {
      const states = record.bots.map((b) => room.botActivity(b.botId)).filter(Boolean);
      const leases = room.agents.terrainWalker.doorLeasesSnapshot();
      maxLeases = Math.max(maxLeases, leases.length);
      if (leases.some((l) => l.waiters.length > 0)) waitSeen = true;
      const waiting = states.find((s) => s.movement && s.movement.phase === 'queued_door');
      if (waiting && !queuedSeen) {
        queuedSeen = true;
        await say('/actstatus');
        await sleep(350);
        const last = texts().filter((s) => /Act Worker/.test(s)).slice(-1)[0] || '';
        statusText = last;
        if (!shot) { shot = true; await page.screenshot({ path: '.qwen/activity_slice_browser.png' }); }
      }
      if (record.bots.every((b) => { const t = room.botTask(b.botId); return t && (t.status === 'done' || t.status === 'failed'); })) break;
      await sleep(40);
    }
    const tasks = record.bots.map((b) => room.botTask(b.botId));
    const chest = room.world.deployables.get(record.chestUid);
    const wood = chest ? (chest.state.items || []).reduce((n, s) => n + (s && s.id === 'wood' ? s.count : 0), 0) : -1;
    const doors = [...room.world.deployables.values()].filter((d) => d.type === 'door');
    const leasesLeft = room.agents.terrainWalker.doorLeasesSnapshot().length;
    check('B2 real-time door contention in the browser: the poll observes a queued waiter, only one lease exists at a time, `/actstatus` returns live activity/mover/lease detail, and both deposits complete through the real closed-then-open door',
      queuedSeen && waitSeen && maxLeases === 1 && /mover|waiting for door|held by/.test(statusText) && tasks.length === 2 && tasks.every((t) => t.status === 'done') && wood === 4 && doors.length === 1 && doors[0].data.open === false && leasesLeft === 0,
      { queuedSeen, waitSeen, maxLeases, statusText, tasks: tasks.map((t) => [t.status, t.reason, t.stepIndex]), wood, doors: doors.map((d) => d.data.open), leasesLeft });

    await sleep(700);
    const remotes = await page.evaluate((ids) => ids.map((id) => { const r = __island.multiplayer.remotePlayers.find((x) => x.botId === id || x.id === id); return r ? { id, x: r.x, y: r.y, z: r.z, alive: r.alive } : null; }), record.bots.map((b) => b.botId));
    const owners = record.bots.map((b) => room.agents.get(b.botId));
    const rendered = await page.evaluate(() => ({ pieces: __island.build.pieces.length, placedDoors: __island.deploy.placed.filter((d) => d.type === 'door').map((d) => ({ open: d.open })) }));
    check('B3 browser rendering/state agree: both workers appear through the ordinary remote-player replication inside the hut, the six generated pieces and real door are rendered, the door is closed and the shared mover has no lease left; zero page errors',
      remotes.length === 2 && remotes.every((r) => r && r.alive !== false) && owners.every((rec, i) => rec && Math.hypot(rec.player.x - remotes[i].x, rec.player.z - remotes[i].z) < 0.12 && Math.abs(rec.player.y - remotes[i].y) < 0.12) &&
      room.world.builds.size === 6 && rendered.pieces === 6 && rendered.placedDoors.length === 1 && rendered.placedDoors[0].open === false && doors.length === 1 && doors[0].data.open === false && errs.length === 0,
      { remotes, server: owners.map((r) => r && [r.player.x, r.player.y, r.player.z]), rendered, errs: errs.slice(0, 5) });
    await page.close();
  } catch (e) { check('browser probe completed without unexpected exception', false, e.stack || e); }
  finally { try { if (browser) await browser.close(); } catch (e) {} try { if (server) await new Promise((r) => server.close(r)); } catch (e) {} }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
