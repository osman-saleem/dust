// Task 44 regression: authored rifle.wav / uzi.wav shot playback, slight
// per-shot pitch variation, thresholded remote distance mixing, and extremely
// fast white hitscan tracer streaks that start at the real held muzzle.
// Run: SHOT=1 node dbg/task44_gun_audio_tracers.js
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, t) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= t;

(async () => {
  const root = path.join(__dirname, '..');
  const rifleHash = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'rifle.wav'))).digest('hex');
  const uziHash = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'uzi.wav'))).digest('hex');
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1800) : '')); };
  check('the owner-supplied rifle.wav and uzi.wav are tracked, separate non-empty PCM files', fs.statSync(path.join(root, 'rifle.wav')).size === 576078 && fs.statSync(path.join(root, 'uzi.wav')).size === 576078 && rifleHash !== uziHash && rifleHash.startsWith('0bac2dee') && uziHash.startsWith('cba53554'), { rifleHash: rifleHash.slice(0, 16), uziHash: uziHash.slice(0, 16) });
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
  const errs = []; page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(`${BASE}/index.html?room=gunfeel_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.guns && window.__island.guns.audioEngine', { timeout: 60000 });
  await sleep(850);
  const ev = (fn, ...args) => page.evaluate(fn, ...args);
  const shot = async (file) => { if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, file) }); };
  const bootAudio = await ev(async () => { const I = __island; await I.guns.audioEngine.ready; return I.guns.audio; });
  check('boot fetches and WebAudio-decodes both WAV files into separate Rifle/Uzi buffers', bootAudio.loaded.rifle && bootAudio.loaded.uzi && near(bootAudio.loaded.rifle.duration, 3, .02) && near(bootAudio.loaded.uzi.duration, 3, .02) && bootAudio.loaded.rifle.channels === 2 && bootAudio.loaded.uzi.channels === 2 && bootAudio.stats.decodeErrors.length === 0 && !bootAudio.unavailable && bootAudio.pending === 0, { context: bootAudio.context, loaded: bootAudio.loaded, errors: bootAudio.stats.decodeErrors });
  check('engine maps weapon names to the corresponding owner URLs ./rifle.wav and ./uzi.wav', bootAudio.urls.rifle === './rifle.wav' && bootAudio.urls.uzi === './uzi.wav' && bootAudio.config.pitchJitter === .055 && bootAudio.config.fullDistanceMeters === 100, { urls: bootAudio.urls, jitter: bootAudio.config.pitchJitter });
  await page.mouse.click(640, 360); await sleep(500);
  await ev(() => { const I = __island, s = I.inventory.slots; for (const [hot, id] of [[24, 'rifle'], [28, 'uzi']]) { const i = s.findIndex((x) => x && x.id === id); [s[hot], s[i]] = [s[i], s[hot]]; } I.inventory.selectHotbar(0); });
  await sleep(1300);
  // Deterministic 240 Hz stepping makes the sub-frame tracer motion inspectable.
  await ev(() => { window.__t44realRAF = window.requestAnimationFrame.bind(window); window.__t44realDelta = clock.getDelta; window.requestAnimationFrame = () => 0; window.__t44dt = 1 / 240; clock.getDelta = () => window.__t44dt; });
  await sleep(240);
  const initial = await ev(() => {
    const I = __island, beforeAudio = I.guns.audio.stats.events.length; I.guns.reset();
    const fired = I.guns.startTrigger(); I.guns.releaseTrigger();
    const tr = I.guns.tracers[0]; const a = I.guns.audio.stats;
    return { fired, beforeAudio, tr, state: I.guns.state, stats: I.guns.stats, lastAudio: a.events[a.events.length - 1], audio: a };
  });
  check('a real first-person Rifle shot immediately plays exactly one local rifle.wav buffer at full level with no distance filter', initial.fired && initial.lastAudio.weapon === 'rifle' && initial.lastAudio.kind === 'local' && initial.lastAudio.scheduled && initial.lastAudio.bufferDuration === 3 && initial.lastAudio.gain === .62 && initial.lastAudio.cutoffHz === 20000 && initial.lastAudio.filtered === false && initial.lastAudio.nodeGraph.type === 'local' && initial.lastAudio.nodeGraph.filter === null && initial.audio.localScheduled === 1, initial.lastAudio);
  check('immediately after the shot a white tracer exists at the actual viewmodel muzzle, with head=tail=start at age zero and a 720 m/s flight time', initial.tr && initial.tr.weapon === 'rifle' && initial.tr.source === 'local' && initial.tr.color === '#ffffff' && initial.tr.opacityMaterial === 'MeshBasicMaterial' && initial.tr.geometryType === 'BufferGeometry' && initial.tr.speed === 720 && initial.tr.age === 0 && initial.tr.progress === 0 && initial.tr.head.every((v, i) => near(v, initial.tr.start[i], 1e-6)) && initial.tr.tail.every((v, i) => near(v, initial.tr.start[i], 1e-6)) && near(initial.tr.flightTime, initial.tr.distance / 720, 1e-9) && initial.tr.visible && initial.tr.opacity === 1 && initial.tr.distance > 5, initial.tr);
  const camMuzzle = await ev(() => { const I = __island; return I.camera.localToWorld(I.guns.muzzleLocal()).toArray(); });
  check('the local tracer starts at the real GLB muzzle in world space (not at the camera centre), aimed toward the crosshair endpoint', initial.tr.start.every((v, i) => near(v, camMuzzle[i], 1e-4)) && Math.hypot(...initial.tr.start.map((v, i) => v - initial.state.lastShotRay.origin[i])) > .5, { start: initial.tr.start, cameraMuzzle: camMuzzle, rayOrigin: initial.state.lastShotRay.origin });
  await ev(() => animate());
  const step1 = await ev(() => ({ tr: __island.guns.tracers[0], audio: __island.guns.audio.stats.events[__island.guns.audio.stats.events.length - 1], flashes: __island.guns.stats.flashes, smoke: __island.guns.state.activeSmoke }));
  await ev(() => animate());
  const step2 = await ev(() => __island.guns.tracers[0]);
  await shot('task44_rifle_tracer.png');
  await ev(() => animate());
  const step3 = await ev(() => __island.guns.tracers[0]);
  const moved1 = Math.hypot(...step1.tr.head.map((v, i) => v - step1.tr.start[i]));
  const moved2 = Math.hypot(...step2.head.map((v, i) => v - step2.start[i]));
  const moved3 = Math.hypot(...step3.head.map((v, i) => v - step3.start[i])), tail3 = Math.hypot(...step3.tail.map((v, i) => v - step3.start[i]));
  check('the tracer line races forward ~3.0 m per 1/240 s frame: head advances, progress rises, then a fixed-length trail remains behind the moving head', near(moved1, 3, .002) && step1.tr.tail.every((v, i) => near(v, step1.tr.start[i], 1e-5)) && near(step1.tr.trailLength, 3, .002) && near(moved2, 6, .004) && step2.progress > step1.tr.progress && near(step2.trailLength, 6, .002) && near(step2.tail.reduce((s, v, i) => s + Math.abs(v - step2.start[i]), 0), 0, 1e-5) && step2.color === '#ffffff' && step2.width > .02 && step2.opacity > .99 && near(moved3, 9, .006) && tail3 > .3 && near(moved3 - tail3, step3.trailLength, .001), { moved1, moved2, moved3, p1: step1.tr.progress, p2: step2.progress, p3: step3.progress, tailDistance3: tail3, trail3: step3.trailLength });
  const flight = await ev(() => {
    const I = __island; const history = []; let frames = 0;
    while (I.guns.state.activeTracers > 0 && frames < 100) { animate(); frames++; const t = I.guns.tracers[0]; if (t) history.push({ frames, age: t.age, progress: t.progress, opacity: t.opacity, visible: t.visible, head: t.head, tail: t.tail, end: t.end, flight: t.flightTime, trailLength: t.trailLength, dir: t.dir }); }
    return { frames, history, state: I.guns.state, stats: I.guns.stats };
  });
  const reached = flight.history.find((h) => h.progress === 1); const fading = flight.history.find((h) => h.age > h.flight && h.opacity < 1); const last = flight.history[flight.history.length - 1];
  check('the head reaches the far endpoint in only ~3 frames at 240 Hz (hitscan arrived at fire time); the trail then fades and its geometry/material are disposed', reached && reached.head.every((v, i) => near(v, reached.end[i], .0001)) && fading && fading.opacity < 1 && fading.visible && last.opacity < .1 && flight.frames < 45 && flight.state.activeTracers === 0 && flight.stats.localTracers === 1 && flight.stats.tracersSpawned === 1, { flightFrames: reached && reached.frames, flightSeconds: reached && reached.age, totalFrames: flight.frames, totalSeconds: +(flight.frames / 240).toFixed(3), lastOpacity: last.opacity, active: flight.state.activeTracers });
  check('local shot also fires its existing muzzle flash/smoke/casing animation during the frozen frames', step1.flashes > 0 && step1.smoke > 0 && step1.audio.scheduled === true, { flashes: step1.flashes, smoke: step1.smoke, audio: step1.audio });
  await ev(() => { window.requestAnimationFrame = window.__t44realRAF; clock.getDelta = window.__t44realDelta; animate(); });
  await sleep(280);
  await ev(() => { const I = __island; I.setPitch(0); I.setYaw(-Math.PI / 2); I.tick(.001); I.guns.reset(); });
  await page.keyboard.press('Digit5'); await sleep(1300);
  const localBefore = await ev(() => { const a = __island.guns.audio.stats; return { events: a.events.length, shots: __island.guns.stats.shots, uziShots: __island.guns.stats.uziShots, scheduled: a.localScheduled }; });
  await page.mouse.down({ button: 'left' }); await sleep(1100); await page.mouse.up({ button: 'left' }); await sleep(320);
  const localAfter = await ev(() => { const I = __island, a = I.guns.audio.stats, e = a.events; return { events: e.length, shots: I.guns.stats.shots, uziShots: I.guns.stats.uziShots, stats: I.guns.guns ? null : null, state: I.guns.state, soundStats: { localScheduled: a.localScheduled, scheduled: a.scheduled, missed: a.missed }, events: e.map((x) => ({ ...x })) }; });
  const newLocal = localAfter.events.slice(localBefore.events);
  const rates = newLocal.map((e) => e.rate);
  check('holding the Uzi plays one author-selected uzi.wav buffer per real bullet, never the Rifle buffer', localAfter.uziShots - localBefore.uziShots === newLocal.length && newLocal.length >= 5 && newLocal.every((e) => e.weapon === 'uzi' && e.kind === 'local' && e.scheduled && e.bufferDuration === 3 && e.gain === .62 && e.filtered === false && e.nodeGraph.type === 'local' && e.nodeGraph.filter === null), { newShots: localAfter.uziShots - localBefore.uziShots, events: newLocal });
  const adjacent = rates.slice(1).map((r, i) => Math.abs(r - rates[i]));
  check('every actual shot uses a slightly different playback rate: in range, non-zero variation, and no adjacent repeats', rates.length >= 6 && rates.every((r) => r >= .945 && r <= 1.055 && Math.abs(r - 1) > .001) && adjacent.every((d) => d >= .0059) && new Set(rates).size === rates.length && Math.min(...rates) < .99 && Math.max(...rates) > 1.01, { rates, adjacentDifferences: adjacent.map((d) => +d.toFixed(4)) });
  check('Rifle and Uzi actual shots are accounted to the right local source buffer and never clip in the gain stage', localAfter.soundStats.localScheduled === localAfter.shots && localAfter.soundStats.missed === 0 && localBefore.scheduled === 1 && localAfter.events[0].weapon === 'rifle' && newLocal.every((e) => e.gain === .62), { localScheduled: localAfter.soundStats.localScheduled, shots: localAfter.shots, missed: localAfter.soundStats.missed });
  const mixes = await ev(() => [0, 4, 8, 20, 50, 77, 99, 100, 105, 130, 150, 220, 267, 330, 400, 420, 421].map((d) => ({ requested: d, ...__island.guns.mixForDistance(d) })));
  const mx = Object.fromEntries(mixes.map((m) => [m.requested, m]));
  check('remote sound is audible and unfiltered through 100 m: full 20 kHz cutoff, zero muffle and no low-pass node at 0–100 m', [0, 4, 8, 20, 50, 77, 99, 100].every((d) => mx[d].cutoffHz === 20000 && mx[d].filtered === false && mx[d].muffle === 0 && mx[d].audible) && mx[0].gain === .68 && mx[100].gain > .2, { at4: mx[4], at77: mx[77], at100: mx[100] });
  check('farther shooters are quieter everywhere beyond 8 m; beyond 100 m the low-pass closes progressively and the sound is additionally attenuated', mixes.every((m, i) => i === 0 || m.gain <= mixes[i - 1].gain + 1e-12) && mx[8].gain > mx[50].gain && mx[50].gain > mx[100].gain && mx[105].filtered === true && mx[105].cutoffHz < 20000 && mx[105].muffle > 0 && mx[130].cutoffHz < mx[105].cutoffHz && mx[130].gain < mx[105].gain && mx[267].cutoffHz < mx[130].cutoffHz && mx[267].gain < mx[130].gain && mx[400].gain > 0 && mx[400].audible && mx[420].gain === 0 && mx[420].audible === false && mx[421].audible === false, Object.fromEntries([8, 20, 50, 77, 100, 105, 130, 150, 220, 267, 330, 400, 420].map((d) => [d, { gain: +mx[d].gain.toFixed(4), cutoff: +mx[d].cutoffHz.toFixed(1), filtered: mx[d].filtered } ])));
  check('all local audio/tracer tests produced zero console or page errors', errs.length === 0, errs.slice(0, 4));
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  process.exitCode = passed === checks.length ? 0 : 1; await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
