// Deterministic regression for the remote-player airborne animation. Before
// the fix each update recomputed legLx from the stride and only applied one
// frame's easing, so at high frame rates the jump pose never accumulated the
// intended tuck (it hovered around legLeft .025 instead of .36). Run with a
// fresh Dust server: node dbg/player_airborne_pose.js
'use strict';
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, eps) => typeof a === 'number' && Math.abs(a - b) <= eps;
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 2000) : '')); };
  let browser; const errs = [];
  try {
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    await page.goto(`${BASE}/index.html?room=airpose_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.multiplayer.online === true', { timeout: 120000 });
    const r = await page.evaluate(async () => {
      const { BlockyPlayer } = await import('./player-models.js');
      const actor = new BlockyPlayer({ id: 'airpose-unit', name: 'Pose Probe', color: '#4f8fc0', seed: 3 });
      const snap = () => { const a = actor.root.userData.animation; return { legLeft: a.legLeft, legRight: a.legRight, armLeft: a.armLeft, armRight: a.armRight, armLeftZ: actor.armL.rotation.z, armRightZ: actor.armR.rotation.z, bob: actor.visual.position.y, airborne: a.airborne, blend: a.airBlend, movingBlend: a.movingBlend, phase: a.phase }; };
      const dt = 1 / 165; // the observed high-rate headless observer cadence
      actor.update(dt, { onGround: true }); const rest = snap();
      const air = {}; for (let i = 0; i < 96; i++) { actor.update(dt, { onGround: false }); if ([0, 5, 11, 29, 95].includes(i)) air[i + 1] = snap(); }
      const full = snap();
      // Idle airborne frames stay tucked; a zero-delta frame must not undo it.
      for (let i = 0; i < 20; i++) actor.update(dt, { onGround: false, moving: false });
      const zeroDt = snap(); actor.update(0, { onGround: false }); const afterZero = snap();
      const land = {}; for (let i = 0; i < 72; i++) { actor.update(dt, { onGround: true }); if ([1, 4, 12, 30, 50, 72].includes(i + 1)) land[i + 1] = snap(); }
      const landed = snap();
      const walk = []; for (let i = 0; i < 42; i++) { actor.update(1 / 60, { onGround: true, moving: true, speed: 3 }); walk.push(snap()); }
      const walked = walk.at(-1), legRange = [Math.min(...walk.map((s) => s.legLeft)), Math.max(...walk.map((s) => s.legLeft))];
      actor.dispose();
      return { dt, rest, air, full, land, landed, walked, legRange, zeroDt, afterZero };
    });
    check('resting player starts in the neutral ground pose with no airborne blend', r.rest.airborne === false && near(r.rest.legLeft, 0, 1e-9) && near(r.rest.legRight, 0, 1e-9) && near(r.rest.blend, 0, 1e-12), r.rest);
    check('at the observed high frame rate the first airborne frame reports the real replicated airborne flag and starts the tuck at a small eased fraction', r.air[1].airborne === true && r.air[1].legLeft > 0.02 && r.air[1].legLeft < 0.04 && r.air[1].legRight < 0, r.air[1]);
    check('successive airborne frames keep accumulating the tuck instead of restarting it: both legs, both arms and the bob move monotonically toward the jump pose', r.air[1].legLeft < r.air[6].legLeft && r.air[6].legLeft < r.air[12].legLeft && r.air[12].legLeft < r.air[30].legLeft && r.air[30].legLeft < r.air[96].legLeft && r.air[6].legLeft > 0.1 && r.air[12].legRight < -0.08 && r.air[12].armLeft < -0.1 && r.air[12].armRight < -0.08, { frame1: r.air[1], frame6: r.air[6], frame12: r.air[12], frame30: r.air[30] });
    check('sustained airborne animation reaches the designed full tucked pose: left/right legs +0.36/-0.30 rad, arms -0.42/-0.32 rad, arms out ±0.34 rad, bob 0.025 m', near(r.full.legLeft, 0.36, 0.003) && near(r.full.legRight, -0.30, 0.003) && near(r.full.armLeft, -0.42, 0.003) && near(r.full.armRight, -0.32, 0.003) && near(r.full.armLeftZ, -0.34, 0.003) && near(r.full.armRightZ, 0.34, 0.003) && near(r.full.bob, 0.025, 0.003) && r.full.blend === 1, r.full);
    check('landing eases the tucked pose back out across frames and settles in the ordinary grounded neutral pose', r.land[1].legLeft < r.air[96].legLeft && r.land[4].legLeft < r.land[1].legLeft && r.land[12].legLeft < r.land[4].legLeft && near(r.land[72].legLeft, 0, 0.02) && Math.abs(r.landed.legLeft) < 0.01 && Math.abs(r.landed.legRight) < 0.01 && Math.abs(r.landed.armLeft) < 0.02 && Math.abs(r.landed.armRight) < 0.02 && Math.abs(r.landed.armLeftZ + 0.06) < 0.02 && Math.abs(r.landed.armRightZ - 0.06) < 0.02, { fullLegLeft: r.full.legLeft, landed: r.landed, samples: r.land });
    check('normal moving animation still alternates the legs through a full stride after the tuck blend', r.walked.airborne === false && r.walked.movingBlend > 0.8 && r.legRange[0] < -0.3 && r.legRange[1] > 0.3 && r.walked.legLeft === -r.walked.legRight, { walked: r.walked, legRange: r.legRange });
    check('idle airborne frames remain tucked and a zero-delta animation frame leaves the pose unchanged (no snap or accumulated NaN)', near(r.zeroDt.legLeft, 0.36, 0.01) && near(r.afterZero.legLeft, r.zeroDt.legLeft, 1e-12) && near(r.afterZero.legRight, -0.30, 0.01), { idle: r.zeroDt, afterZero: r.afterZero });
    check('no page or console errors while exercising the player-model airborne animation', errs.length === 0, errs.slice(0, 5));
  } catch (e) { console.error('FATAL', e); checks.push(false); }
  if (browser) await browser.close();
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length); process.exitCode = passed === checks.length ? 0 : 1;
})();
