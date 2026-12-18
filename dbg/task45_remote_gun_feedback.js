// Task 45 regression: a remote player visibly holds the authored GLB firearm,
// recoils it as a third-person world model, produces a world muzzle flash and
// white tracer when firing, and their replicated shot is heard through the
// correct weapon sound with varied pitch and distance gain / >100 m low-pass.
// Run: SHOT=1 node dbg/task45_remote_gun_feedback.js
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, t) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= t;

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const room = 'gunremote_' + Date.now(), allErrs = [];
  async function mk(name) {
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 }); const errs = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    await page.goto(`${BASE}/index.html?room=${room}&name=${name}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.guns && window.__island.guns.audioEngine && window.__island.multiplayer.online === true', { timeout: 60000 });
    await page.evaluate(() => __island.guns.audioEngine.ready);
    await sleep(320); allErrs.push({ name, errs }); return { page, errs, name };
  }
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1900) : '')); };
  const shot = async (p, file) => { if (process.env.SHOT) await p.page.screenshot({ path: path.join(__dirname, file) }); };
  const A = await mk('Alice'), B = await mk('Bob');
  const ev = (p, fn, ...args) => p.page.evaluate(fn, ...args);
  const front = async (p, ms = 300) => { await p.page.bringToFront(); await sleep(ms); };
  await front(A); await A.page.mouse.click(640, 360); await sleep(500);
  await front(B); await B.page.mouse.click(640, 360); await sleep(500);
  await ev(B, () => { const I = __island; I.warp(133, 69); I.setYaw(Math.PI); I.setPitch(-.12); I.tick(.001); I.multiplayer.syncNow(); });
  await front(A);
  await ev(A, () => { const I = __island, s = I.inventory.slots;
    for (const [hot, id] of [[24, 'rifle'], [28, 'uzi']]) { const i = s.findIndex((x) => x && x.id === id); [s[hot], s[i]] = [s[i], s[hot]]; }
    I.warp(133, 73); I.setYaw(Math.PI / 2); I.setPitch(0); I.tick(.001); I.multiplayer.syncNow(); I.inventory.selectHotbar(0); });
  await sleep(1900);
  await front(B, 900); // Bob is the foreground observer; his rAF keeps the remote avatar/pose live.
  const remoteGun = (id) => ev(B, (id) => {
    const I = __island, r = I.multiplayer.remotePlayers.find((q) => q.name === 'Alice');
    if (!r) return null;
    r.model.updateMatrixWorld(true);
    const gun = r.model.getObjectByName('remote-held-' + id);
    const anchor = gun ? gun.parent : null;
    const marker = gun ? gun.getObjectByName('gun-muzzle-world') : null;
    let meshes = 0, tris = 0; if (gun) gun.traverse((o) => { if (o.isMesh) { meshes++; tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; } });
    const V = I.camera.position.constructor, mw = marker ? new V().setFromMatrixPosition(marker.matrixWorld) : null;
    return { id: r.id, tool: r.target && r.target.tool, anim: r.animation, gunInHand: r.model.userData.gunInHand,
      exists: !!gun, visible: !!(gun && gun.visible), anchorVisible: !!(anchor && anchor.visible), sameAnchor: !!(anchor && anchor.name === 'gun-hold-anchor'),
      anchorParent: anchor && anchor.parent ? anchor.parent.name : null, scale: gun ? gun.scale.toArray() : null, yaw: gun ? gun.rotation.y : null,
      userData: gun ? { remoteHeldGun: !!gun.userData.remoteHeldGun, remoteWeapon: gun.userData.remoteWeapon } : null,
      meshes, tris, anchorPos: anchor ? anchor.position.toArray() : null, anchorRot: anchor ? anchor.rotation.toArray().slice(0, 3) : null,
      gunPos: gun ? gun.position.toArray() : null, gunQuat: gun ? gun.quaternion.toArray() : null,
      muzzleWorld: mw ? mw.toArray() : null, audio: I.guns.audio.stats, guns: I.guns.stats, state: I.guns.state };
  }, id);

  const r0 = await remoteGun('rifle');
  check('Bob actually sees Alice holding the authored GLB Rifle in a two-handed third-person pose before any shot', r0 && r0.gunInHand === 'rifle' && r0.anim.tool === 'rifle' && r0.anim.gunInHand === 'rifle' && r0.exists && r0.visible && r0.anchorVisible && r0.sameAnchor && r0.anchorParent && r0.userData.remoteHeldGun && r0.userData.remoteWeapon === 'rifle' && r0.meshes === 496 && r0.tris === 73720 && r0.scale.every((v) => near(v, .27, 1e-9)) && near(r0.yaw, Math.PI / 2, 1e-6) && r0.anim.armLeft > .9 && r0.anim.armRight > .9 && r0.anim.gunShots === 0 && r0.audio.remoteScheduled === 0, r0);
  check('Alice’s Rifle sits forward of her chest at the correct right-handed offset and its real muzzle socket is ahead toward her facing direction', r0 && r0.muzzleWorld && near(r0.anchorPos[0], .155, 1e-6) && near(r0.anchorPos[1], .325, 1e-6) && near(r0.anchorPos[2], -.43, 1e-6) && r0.muzzleWorld[0] < 132.4 && r0.muzzleWorld[0] > 131.7 && r0.muzzleWorld[2] > 72.6 && r0.muzzleWorld[2] < 73.2 && r0.muzzleWorld[1] > 119.8 && r0.muzzleWorld[1] < 120.4, { anchor: r0 && r0.anchorPos, muzzle: r0 && r0.muzzleWorld });

  // Freeze Bob's rAF and advance the observer's world by exact dt steps.
  await ev(B, () => { window.__t45realRAF = window.requestAnimationFrame.bind(window); window.__t45realDelta = clock.getDelta; window.__t45dt = .008; window.requestAnimationFrame = () => 0; clock.getDelta = () => window.__t45dt; });
  await sleep(260);
  const aId = r0.id, audioBefore = r0.audio.events.length;
  await ev(A, () => { const I = __island; I.guns.reset(); return { fired: I.guns.startTrigger(), other: I.guns.releaseTrigger() }; });
  await sleep(160);
  const arrivedRifle = await remoteGun('rifle');
  check('Alice’s accepted shot is replicated to Bob even though it misses him: one remote event, one third-person flash, one white tracer', arrivedRifle.guns.remoteShotsReceived === 1 && arrivedRifle.guns.remoteFlashes === 1 && arrivedRifle.guns.remoteTracers === 1 && arrivedRifle.state.activeWorldFlashes === 1 && arrivedRifle.state.activeTracers === 1 && arrivedRifle.audio.events.length === audioBefore + 1, { gm: arrivedRifle.guns, state: arrivedRifle.state, audioCount: arrivedRifle.audio.events.length });
  const rifleAudio = arrivedRifle.audio.events[arrivedRifle.audio.events.length - 1];
  const rifleMix = (await ev(B, (d) => __island.guns.mixForDistance(d), rifleAudio.distance));
  check('Bob hears Alice’s Rifle shot through rifle.wav as a scheduled remote WebAudio source at near distance: quieter distance gain, open 20 kHz filter, no lowpass node', rifleAudio.weapon === 'rifle' && rifleAudio.kind === 'remote' && rifleAudio.sourceId === aId && rifleAudio.shotId === 1 && rifleAudio.scheduled && rifleAudio.bufferDuration === 3 && rifleAudio.distance > 3.5 && rifleAudio.distance < 5 && near(rifleAudio.gain, rifleMix.gain, 1e-9) && near(rifleAudio.gain, .68, 1e-6) && rifleAudio.cutoffHz === 20000 && rifleAudio.filtered === false && rifleAudio.nodeGraph.type === 'remote' && rifleAudio.nodeGraph.filter === null && arrivedRifle.audio.remoteScheduled === 1, rifleAudio);
  const arrivedTracer = arrivedRifle.state.activeTracers === 1 ? (await ev(B, () => __island.guns.tracers[0])) : null;
  const arrivedFlash = arrivedRifle.state.activeWorldFlashes === 1 ? (await ev(B, () => __island.guns.worldFlashes[0])) : null;
  check('the remote muzzle flash is a bright multi-sprite world effect at Alice’s authored GLB muzzle, not attached to Bob’s first-person camera', arrivedFlash && arrivedFlash.weapon === 'rifle' && arrivedFlash.spriteCount === 3 && arrivedFlash.maxOpacity === 1 && arrivedFlash.age === 0 && near(arrivedFlash.at[0], r0.muzzleWorld[0], .1) && near(arrivedFlash.at[2], r0.muzzleWorld[2], .05) && arrivedRifle.state.lastRemote.muzzle.every((v, i) => near(v, r0.muzzleWorld[i], .15)), { flash: arrivedFlash, muzzle: r0.muzzleWorld, remote: arrivedRifle.state.lastRemote });
  check('the remote tracer is a white line born at Alice’s world muzzle and aimed at the server shot endpoint, with the same 720 m/s speed', arrivedTracer && arrivedTracer.source === 'remote' && arrivedTracer.weapon === 'rifle' && arrivedTracer.attacker === aId && arrivedTracer.color === '#ffffff' && arrivedTracer.opacityMaterial === 'MeshBasicMaterial' && arrivedTracer.speed === 720 && arrivedTracer.age === 0 && arrivedTracer.progress === 0 && arrivedTracer.head.every((v, i) => near(v, arrivedTracer.start[i], 1e-6)) && arrivedTracer.start.every((v, i) => near(v, arrivedRifle.state.lastRemote.muzzle[i], .05)) && arrivedTracer.end.every((v, i) => near(v, arrivedRifle.state.lastRemote.end[i], .001)) && arrivedTracer.distance > 5, { tracer: arrivedTracer, remote: arrivedRifle.state.lastRemote });
  // One deterministic 8 ms world frame (a 120 Hz observer render).
  const frame1 = await ev(B, () => { animate(); const I = __island, r = I.multiplayer.remotePlayers.find((q) => q.name === 'Alice');
    const gun = r.model.getObjectByName('remote-held-rifle'), anchor = gun.parent;
    return { tracer: I.guns.tracers[0], flash: I.guns.worldFlashes[0], anim: r.animation, anchorPos: anchor.position.toArray(), anchorRot: anchor.rotation.toArray().slice(0, 3), gunPos: gun.position.toArray(), gunQuat: gun.quaternion.toArray(), stats: I.guns.stats }; });
  await shot(B, 'task45_remote_rifle_fire.png');
  const RTR = r0.anim.gunKick, RMIX = rifleMix;
  check('the remote Rifle world model animates recoil: arms/jolt kick is live, gun anchor shifts back/up and pitches muzzle-up, then is not static', frame1.anim.gunShots === 1 && frame1.anim.gunLastShot.weapon === 'rifle' && frame1.anim.gunKick > .25 && frame1.anchorPos[2] > r0.anchorPos[2] + .015 && frame1.anchorPos[1] > r0.anchorPos[1] + .002 && frame1.anchorRot[0] > r0.anchorRot[0] + .05 && frame1.anim.armRight > r0.anim.armRight + .03, { restAnchor: r0.anchorPos, restRot: r0.anchorRot, recoilAnchor: frame1.anchorPos, recoilRot: frame1.anchorRot, restArms: [r0.anim.armLeft, r0.anim.armRight], kick: frame1.anim.gunKick });
  check('the observer renders a clear white trail segment behind the remote bullet after its first 8 ms frame, at ~5.76 m of travel', frame1.tracer.age === .008 && near(frame1.tracer.progress, .008 * 720 / arrivedTracer.distance, 1e-3) && near(Math.hypot(...frame1.tracer.head.map((v, i) => v - arrivedTracer.start[i])), 5.76, .002) && frame1.tracer.opacity === 1 && frame1.tracer.visible && frame1.tracer.color === '#ffffff' && frame1.tracer.tail.some((v, i) => Math.abs(v - arrivedTracer.start[i]) > .1) && frame1.tracer.width > .02, { tracer: frame1.tracer });
  check('the remote muzzle flash is still visible/fading and its world sprites follow the shot animation', frame1.flash.age === .008 && frame1.flash.maxOpacity > .5 && frame1.flash.maxOpacity < 1 && frame1.flash.spriteCount === 3 && frame1.flash.weapon === 'rifle', { flash: frame1.flash });

  // Let the observer's rAF remain frozen, but finish stepping both effects and the spring.
  const settledRifle = await ev(B, () => {
    const I = __island, r = I.multiplayer.remotePlayers.find((q) => q.name === 'Alice'); let frames = 0; const seen = [];
    while (frames < 150) { animate(); frames++; const s = I.guns.state, g = r.model.getObjectByName('remote-held-rifle').parent;
      if (frames === 1) seen.push({ age: s.activeTracers ? I.guns.tracers[0].age : null, opacity: s.activeTracers ? I.guns.tracers[0].opacity : null });
      if (s.activeTracers === 0 && s.activeWorldFlashes === 0 && (r.model.userData.gunKick || 0) === 0) break; }
    const g = r.model.getObjectByName('remote-held-rifle'), a = g.parent;
    return { frames, state: I.guns.state, anim: { ...r.model.userData.animation }, anchorPos: a.position.toArray(), anchorRot: a.rotation.toArray().slice(0, 3), gunPos: g.position.toArray(), gunQuat: g.quaternion.toArray(), seen, stats: I.guns.stats };
  });
  check('after the remote burst effect fades, the tracer is disposed and the world-model spring returns exactly to the resting held pose', settledRifle.state.activeTracers === 0 && settledRifle.state.activeWorldFlashes === 0 && Math.abs(settledRifle.anim.gunKick) < .001 && settledRifle.anchorPos.every((v, i) => near(v, r0.anchorPos[i], 1e-4)) && settledRifle.anchorRot.every((v, i) => near(v, r0.anchorRot[i], 1e-4)) && settledRifle.gunPos.every((v, i) => near(v, r0.gunPos[i], 1e-5)) && settledRifle.gunQuat.every((v, i) => near(v, r0.gunQuat[i], 1e-5)) && settledRifle.frames >= 10 && settledRifle.frames < 150 && settledRifle.stats.remoteTracers === 1 && settledRifle.stats.remoteFlashes === 1, { frames: settledRifle.frames, anim: settledRifle.anim, anchor: settledRifle.anchorPos, rest: r0.anchorPos, state: settledRifle.state });

  // ---------- Uzi world model + unique firing animation/flash/tracer/audio ----------
  await ev(A, () => { const I = __island; I.setPitch(0); I.tick(.001); I.inventory.selectHotbar(4); I.multiplayer.syncNow(); I.guns.reset(); });
  await sleep(180);
  const uziRest = await ev(B, () => { animate(); const I = __island, r = I.multiplayer.remotePlayers.find((q) => q.name === 'Alice');
    const u = r.model.getObjectByName('remote-held-uzi'), rf = r.model.getObjectByName('remote-held-rifle');
    let meshes = 0, tris = 0; u.traverse((o) => { if (o.isMesh) { meshes++; tris += (o.geometry.index ? o.geometry.index.count : o.geometry.attributes.position.count) / 3; } });
    return { anim: r.animation, gunInHand: r.model.userData.gunInHand, uexists: !!u, uvisible: u && u.visible, rvisible: rf && rf.visible, uScale: u.scale.toArray(), uYaw: u.rotation.y,
      meshes, tris, anchorPos: u.parent.position.toArray(), anchorRot: u.parent.rotation.toArray().slice(0, 3), gunPos: u.position.toArray(), gunQuat: u.quaternion.toArray(), audioCount: I.guns.audio.stats.events.length }; });
  check('when Alice switches to Uzi, Bob sees the authored 340-part/63,324-triangle Uzi GLB in her hands (Rifle hidden) in the Uzi hand pose', uziRest.anim.tool === 'uzi' && uziRest.anim.gunInHand === 'uzi' && uziRest.gunInHand === 'uzi' && uziRest.uexists && uziRest.uvisible && uziRest.rvisible === false && uziRest.meshes === 340 && uziRest.tris === 63324 && uziRest.uScale.every((v) => near(v, .27, 1e-9)) && near(uziRest.uYaw, -Math.PI / 2, 1e-6) && uziRest.anim.armLeft > .9 && uziRest.anim.armRight > .9, uziRest);
  await ev(A, () => { const I = __island; I.guns.startTrigger(); I.guns.releaseTrigger(); });
  await sleep(160);
  const arrivedUzi = await remoteGun('uzi');
  const uziAudio = arrivedUzi.audio.events[arrivedUzi.audio.events.length - 1];
  check('Bob hears Alice’s Uzi shot as the distinct uzi.wav source (not Rifle), slightly re-pitched independently from her local sound', uziAudio.weapon === 'uzi' && uziAudio.kind === 'remote' && uziAudio.sourceId === aId && uziAudio.shotId === 2 && uziAudio.scheduled && uziAudio.bufferDuration === 3 && uziAudio.rate !== rifleAudio.rate && uziAudio.rate >= .945 && uziAudio.rate <= 1.055 && arrivedUzi.audio.events.length === audioBefore + 2 && arrivedUzi.audio.remoteScheduled === 2 && arrivedUzi.guns.remoteShotsReceived === 2 && arrivedUzi.guns.remoteFlashes === 2 && arrivedUzi.guns.remoteTracers === 2, { uzi: uziAudio, rifleRate: rifleAudio.rate, count: arrivedUzi.audio.events.length, guns: arrivedUzi.guns });
  const uziFrame = await ev(B, () => { animate(); const I = __island, r = I.multiplayer.remotePlayers.find((q) => q.name === 'Alice'), u = r.model.getObjectByName('remote-held-uzi');
    return { tracer: I.guns.tracers[0], flash: I.guns.worldFlashes[0], anim: r.animation, anchorPos: u.parent.position.toArray(), anchorRot: u.parent.rotation.toArray().slice(0, 3), gunPos: u.position.toArray() }; });
  await shot(B, 'task45_remote_uzi_fire.png');
  check('the remote Uzi world model gets its own live recoil animation and stays weaker than the Rifle kick; anchor kick back/up and muzzle rise are visible', uziFrame.anim.gunKick > .1 && uziFrame.anim.gunKick < frame1.anim.gunKick && uziFrame.anim.gunShots === 2 && uziFrame.anim.gunLastShot.weapon === 'uzi' && uziFrame.anchorPos[2] > uziRest.anchorPos[2] + .008 && uziFrame.anchorRot[0] > uziRest.anchorRot[0] + .025 && uziFrame.tracer.weapon === 'uzi' && uziFrame.tracer.source === 'remote' && uziFrame.tracer.color === '#ffffff' && uziFrame.flash.weapon === 'uzi' && uziFrame.flash.spriteCount === 3 && uziFrame.flash.maxOpacity > .5 && uziFrame.flash.at.every((v, i) => Math.abs(v - arrivedUzi.state.lastRemote.muzzle[i]) < .12), { rest: uziRest.anchorPos, recoil: uziFrame.anchorPos, rotRest: uziRest.anchorRot, rotKick: uziFrame.anchorRot, rifleKick: frame1.anim.gunKick, uziKick: uziFrame.anim.gunKick, tracer: uziFrame.tracer, flash: uziFrame.flash });
  const settledUzi = await ev(B, () => { const I = __island, r = I.multiplayer.remotePlayers.find((q) => q.name === 'Alice'), u = r.model.getObjectByName('remote-held-uzi'); let frames = 0;
    while (frames < 150) { animate(); frames++; if (I.guns.state.activeTracers === 0 && I.guns.state.activeWorldFlashes === 0 && (r.model.userData.gunKick || 0) === 0) break; }
    return { frames, anim: { ...r.model.userData.animation }, anchorPos: u.parent.position.toArray(), anchorRot: u.parent.rotation.toArray().slice(0, 3), state: I.guns.state }; });
  check('remote Uzi effects also expire cleanly and the Uzi world model settles back into its own rest pose', settledUzi.state.activeTracers === 0 && settledUzi.state.activeWorldFlashes === 0 && Math.abs(settledUzi.anim.gunKick) < .001 && settledUzi.anchorPos.every((v, i) => near(v, uziRest.anchorPos[i], 1e-4)) && settledUzi.anchorRot.every((v, i) => near(v, uziRest.anchorRot[i], 1e-4)), { frames: settledUzi.frames, anim: settledUzi.anim, pos: settledUzi.anchorPos, restPos: uziRest.anchorPos, rot: settledUzi.anchorRot, restRot: uziRest.anchorRot, state: settledUzi.state.activeTracers });
  // Restore Bob's realtime rAF/audio clock for end-to-end distance tests.
  await ev(B, () => { window.requestAnimationFrame = window.__t45realRAF; clock.getDelta = window.__t45realDelta; animate(); });
  await sleep(350);

  // ---------- Actual replicated distance mixing on Bob ----------
  const shootAndRead = async () => {
    const before = await ev(B, () => __island.guns.audio.stats.events.length);
    await ev(A, () => { const I = __island; I.guns.startTrigger(); I.guns.releaseTrigger(); });
    let ok = false; for (let i = 0; i < 30; i++) { await sleep(50); const n = await ev(B, () => __island.guns.audio.stats.events.length); if (n > before) { ok = true; break; } }
    return ev(B, () => { const I = __island, a = I.guns.audio.stats, e = a.events[a.events.length - 1]; return { e: { ...e }, lastRemote: { ...I.guns.stats.lastRemote }, count: a.events.length, scheduled: a.remoteScheduled }; });
  };
  const distances = [];
  for (const x of [210, 300, 400]) {
    await sleep(260); // > Uzi cooldown and allow any previous reply to settle
    const listener = await ev(B, (x) => { const I = __island; I.warp(x, 73); I.tick(.001); I.multiplayer.syncNow(); return I.camera.position.toArray(); }, x);
    await sleep(220);
    const r = await shootAndRead(); if (!r.lastRemote || !r.e) break;
    const mix = await ev(B, (d) => __island.guns.mixForDistance(d), r.e.distance);
    distances.push({ x, listener, e: r.e, mix, count: r.count, scheduled: r.scheduled });
  }
  check('end-to-end replicated shots from the same Alice reach Bob at three increasing distances and every event is on uzi.wav', distances.length === 3 && distances.every((d) => d.e.kind === 'remote' && d.e.weapon === 'uzi' && d.e.sourceId === aId && d.e.scheduled && d.e.bufferDuration === 3) && distances[0].e.distance < distances[1].e.distance && distances[1].e.distance < distances[2].e.distance, distances.map((d) => ({ e: d.e, listener: d.listener })));
  const d77 = distances[0] && distances[0].e, dMid = distances[1] && distances[1].e, dFar = distances[2] && distances[2].e;
  check('at the first far placement (<100 m) Bob still hears Alice clearly: 20 kHz cutoff, no lowpass filter node, but distance gain is already lower than point-blank', d77 && d77.distance <= 100 && d77.distance > 40 && d77.filtered === false && d77.cutoffHz === 20000 && d77.nodeGraph.filter === null && d77.nodeGraph.type === 'remote' && near(d77.gain, .68 / (1 + (d77.distance - 8) / 70), 1e-9) && d77.gain < rifleAudio.gain && d77.gain > .2, { farObserved: d77 });
  check('beyond 100 m Bob receives a quieter, low-pass filtered uzi.wav: real BiquadFilter lowpass at the computed cutoff and attenuated gain', dMid && dFar && dMid.distance > 100 && dFar.distance > dMid.distance && dMid.filtered === true && dMid.cutoffHz < 20000 && dMid.cutoffHz > 1000 && dMid.nodeGraph.filter && dMid.nodeGraph.filter.type === 'lowpass' && near(dMid.nodeGraph.filter.frequencyHz, dMid.cutoffHz, 1e-9) && near(dMid.nodeGraph.filter.Q, .7071, 1e-9) && near(dMid.nodeGraph.gain, dMid.gain, 1e-9) && near(dMid.gain, .68 * dMid.attenuation, 1e-9) && dMid.gain < d77.gain && dMid.muffle > 0.3 && dMid.muffle < 1, { mid: dMid, far: dFar });
  check('at the farthest placement the filter is darker (lower cutoff) and gain is quieter still than the moderate distance', dFar.cutoffHz < dMid.cutoffHz && dFar.gain < dMid.gain && dFar.gain > .01 && dFar.cutoffHz > 400 && dFar.nodeGraph.filter && dFar.nodeGraph.filter.type === 'lowpass' && near(dFar.nodeGraph.filter.frequencyHz, dFar.cutoffHz, 1e-9) && dFar.muffle > dMid.muffle && dFar.scheduled === true, { mid: { d: dMid && dMid.distance, gain: dMid && dMid.gain, cutoff: dMid && dMid.cutoffHz }, far: { d: dFar && dFar.distance, gain: dFar && dFar.gain, cutoff: dFar && dFar.cutoffHz, nodes: dFar && dFar.nodeGraph } });
  const bobAudio = await ev(B, () => __island.guns.audio.stats);
  const remoteRates = bobAudio.events.filter((e) => e.kind === 'remote').map((e) => e.rate);
  const remAdj = remoteRates.slice(1).map((r, i) => Math.abs(r - remoteRates[i]));
  check('Bob’s five heard shots (Rifle + Uzi close, plus three distant Uzi shots) all use slightly varied pitch rates and were all scheduled without decode misses', remoteRates.length === 5 && remAdj.every((d) => d >= .0059) && remoteRates.every((r) => r >= .945 && r <= 1.055) && new Set(remoteRates).size === remoteRates.length && bobAudio.remoteScheduled === 5 && bobAudio.missed === 0 && bobAudio.queued === 0 && bobAudio.decodeErrors.length === 0, { remoteRates, differences: remAdj.map((d) => +d.toFixed(4)), remoteScheduled: bobAudio.remoteScheduled, missed: bobAudio.missed });
  check('no console/page errors occurred on Alice or Bob during firearm audio, tracer, remote animation and distance tests', allErrs.every((e) => e.errs.length === 0), allErrs.map((e) => ({ name: e.name, errors: e.errs.slice(0, 4) })));
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  process.exitCode = passed === checks.length ? 0 : 1; await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
