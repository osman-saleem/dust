// Task 49 regression: observers get the same intensity tuning on the remote
// world model — triple Rifle/Uzi firing recoil and double world muzzle flashes.
// Run: SHOT=1 node dbg/task49_remote_recoil_flash.js
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, t) => Math.abs(a - b) <= t;
(async () => {
  const checks = []; const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1800) : '')); };
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const room = 'gunrecoil3_' + Date.now(), errs = [];
  async function mk(name) { const p = await browser.newPage(); await p.setViewport({ width: 1280, height: 720 }); p.on('pageerror', (e) => errs.push(name + ': ' + e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(name + ': ' + m.text()); });
    await p.goto(`${BASE}/index.html?room=${room}&name=${name}`, { waitUntil: 'domcontentloaded', timeout: 180000 }); await p.waitForFunction('window.__island && __island.guns && __island.multiplayer.online', { timeout: 60000 }); await sleep(500); return p; }
  const A = await mk('Alice'), B = await mk('Bob'), ev = (p, fn, ...args) => p.evaluate(fn, ...args);
  await A.bringToFront(); await sleep(250); await A.mouse.click(640, 360); await sleep(480);
  await B.bringToFront(); await sleep(250); await B.mouse.click(640, 360); await sleep(480);
  await ev(B, () => { const I = __island; I.setDayTime(.30); I.warp(133, 69); I.setYaw(Math.PI); I.setPitch(-.12); I.tick(.001); I.multiplayer.syncNow(); });
  await A.bringToFront(); await sleep(240);
  await ev(A, () => { const I = __island, s = I.inventory.slots; for (const [hot, id] of [[24, 'rifle'], [28, 'uzi']]) { const i = s.findIndex((x) => x && x.id === id); [s[hot], s[i]] = [s[i], s[hot]]; } I.warp(133, 73); I.setYaw(Math.PI / 2); I.setPitch(0); I.tick(.001); I.multiplayer.syncNow(); I.inventory.selectHotbar(0); });
  await sleep(1900); await B.bringToFront(); await sleep(900);
  await ev(B, () => { window.requestAnimationFrame = () => 0; clock.getDelta = () => .008; }); await sleep(260);
  const pose = (id) => ev(B, (id) => { const I = __island, r = I.multiplayer.remotePlayers.find((q) => q.name === 'Alice'), g = r.model.getObjectByName('remote-held-' + id), a = g.parent;
    return { anim: { ...r.model.userData.animation }, pos: a.position.toArray(), rot: a.rotation.toArray().slice(0, 3), gunPos: g.position.toArray(), gunQuat: g.quaternion.toArray(), flash: I.guns.worldFlashes[0] || null,
      flashScales: I.scene.children.filter((o) => o.name === 'remote-gun-muzzle-flash').flatMap((s) => s.children.map((c) => c.scale.x)), stats: I.guns.stats, state: I.guns.state }; }, id);
  const oldFlash = { rifle: .32, uzi: .235 }, newFlash = { rifle: .64, uzi: .47 };
  const results = {};
  for (const [id, hot] of [['rifle', 0], ['uzi', 4]]) {
    if (id === 'uzi') {
      await ev(A, () => { const I = __island; I.inventory.selectHotbar(4); I.setPitch(0); I.tick(.001); I.multiplayer.syncNow(); I.guns.reset(); }); await sleep(240);
      await ev(B, () => animate()); await sleep(100);
    }
    const rest = await pose(id); const before = rest.stats.remoteShotsReceived;
    await ev(A, () => { const I = __island; I.guns.reset(); return { fired: I.guns.startTrigger(), released: I.guns.releaseTrigger() }; }); await sleep(170);
    const arrived = await pose(id);
    check(`${id}: observer’s remote world flash core is exactly 2x the old authored base size (${oldFlash[id]}→${newFlash[id]}), with the same 3-sprite burst`, arrived.stats.remoteShotsReceived === before + 1 && arrived.flash && arrived.flash.weapon === id && arrived.flash.age === 0 && near(arrived.flash.size, newFlash[id], 1e-12) && arrived.flash.size === oldFlash[id] * 2 && arrived.flash.spriteCount === 3 && arrived.flash.maxOpacity === 1 && arrived.flashScales.length === 3 && near(Math.max(...arrived.flashScales), newFlash[id], 1e-6) && near(arrived.flashScales[1], newFlash[id] * .52, 1e-6) && near(arrived.flashScales[2], newFlash[id] * .42, 1e-6), { arrival: arrived.flash, liveSpriteScales: arrived.flashScales });
    const first = await ev(B, (id) => { animate(); const I = __island, r = I.multiplayer.remotePlayers.find((q) => q.name === 'Alice'), g = r.model.getObjectByName('remote-held-' + id), a = g.parent;
      return { anim: { ...r.model.userData.animation }, pos: a.position.toArray(), rot: a.rotation.toArray().slice(0, 3), flash: I.guns.worldFlashes[0] || null, flashScales: I.scene.children.filter((o) => o.name === 'remote-gun-muzzle-flash').flatMap((s) => s.children.map((c) => c.scale.x)) }; }, id);
    if (process.env.SHOT) await B.screenshot({ path: path.join(__dirname, `task49_remote_${id}_recoil_flash.png`) });
    const peak = await ev(B, (id) => { const I = __island, r = I.multiplayer.remotePlayers.find((q) => q.name === 'Alice'); let v = 0, i = 0; while (i < 120) { animate(); i++; v = Math.max(v, Math.abs(r.model.userData.gunKick || 0)); if (I.guns.state.activeTracers === 0 && I.guns.state.activeWorldFlashes === 0 && r.model.userData.gunKick === 0) break; } return { v, frames: i, restPos: r.model.getObjectByName('remote-held-' + id).parent.position.toArray() }; }, id);
    results[id] = { rest, first, peak, arrived };
  }
  for (const id of ['rifle', 'uzi']) {
    const { rest, first, peak } = results[id];
    const minFirst = id === 'rifle' ? 1.1 : .72, minBack = id === 'rifle' ? .06 : .04, minUp = id === 'rifle' ? .008 : .005, minRot = id === 'rifle' ? .14 : .08;
    const oldFirstAt8ms = id === 'rifle' ? .473088 : .305536; // measured old spring result at this same dt; linear response scales exactly with impulse
    check(`${id}: remote avatar’s first 8ms recoil frame is exactly 3x the old same-clock result (${oldFirstAt8ms}→${(oldFirstAt8ms * 3).toFixed(6)}) — anchor kicks back/up and muzzle pitches up`, first.anim.gunKick > minFirst && near(first.anim.gunKick, oldFirstAt8ms * 3, 1e-9) && first.anim.gunShots === rest.anim.gunShots + 1 && first.anim.gunLastShot.weapon === id && first.pos[2] > rest.pos[2] + minBack && first.pos[1] > rest.pos[1] + minUp && first.rot[0] > rest.rot[0] + minRot && near(rest.anim.gunKick, 0, 1e-9), { restKick: rest.anim.gunKick, firstKick: first.anim.gunKick, oldFirstAt8ms, firstAnchorPos: first.pos, restAnchorPos: rest.pos, firstRot: first.rot, restRot: rest.rot });
    check(`${id}: full remote firing spring peaks much higher than the old normalized range and settles exactly back to the resting hold pose; effects clear`, peak.v > (id === 'rifle' ? 2.1 : 1.3) && peak.frames < 120 && peak.restPos.every((v, i) => near(v, rest.pos[i], 1e-4)), { peakKick: peak.v, frames: peak.frames, restFinal: peak.restPos, restInitial: rest.pos });
  }
  check('observer captures larger scaled world sprites as they animate (3 sprites; core at its .64/.47 base, tongues expanded too), with zero errors on either client', results.rifle.first.flash && near(results.rifle.first.flash.age, .008, 1e-9) && results.rifle.first.flashScales.length === 3 && Math.max(...results.rifle.first.flashScales) > .64 * .85 && Math.max(...results.uzi.first.flashScales) > .47 * .85 && errs.length === 0, { rifleScalesAt8ms: results.rifle.first.flashScales, uziScalesAt8ms: results.uzi.first.flashScales, errors: errs.slice(0, 3) });
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  process.exitCode = passed === checks.length ? 0 : 1; await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
