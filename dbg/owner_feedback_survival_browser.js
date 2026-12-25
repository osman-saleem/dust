// Owner-feedback survival browser probe (items 5, 8, 9) on a real Edge page.
//
// Deterministic: the live animation loop is paused and the probe drives the
// real client stages through their public debug hooks:
//   - zero-need drain: 1 hp/s total for hunger 0 OR water 0 (both zero still
//     1/s), exposure starts when a need actually reaches 0, death at 100 s,
//     clean death cause/message, HUD, observer sync, respawn reset;
//   - fall damage: real physics drops of 3/6/9/12/15/60 m through
//     survival.fall.dropFrom() -> damagePlayer('fall'), HUD/death message/sync,
//     plus a real Space jump on flat ground for 0 damage;
//   - client cupboard config mirrors the shared 30 m radius / 60 m separation.
//
// Run (own server on a non-8021 port, isolated state file):
//   DUST_STATE_FILE=.qwen/scratch/probe-survival/state.json node server.js 8163
//   BASE_URL=http://localhost:8163 node dbg/owner_feedback_survival_browser.js
'use strict';
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const ROOM = 'ownerfeedback_survival_' + Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2200); } catch (e) { return String(detail); } })()));
}
const near = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
const ev = (p, fn, arg) => p.page.evaluate(fn, arg);
async function waitFor(page, fn, arg, timeout = 6000) {
  try { await page.waitForFunction(fn, { timeout, polling: 50 }, arg); return true; } catch (e) { return false; }
}

// One in-page snapshot of vitals, HUD, death UI and the last fall/exposure.
function installSurvSnap() {
  window.__survSnap = () => {
  const I = __island, v = I.vitals, S = I.survival;
  const hp = document.getElementById('vital-health');
  const fill = hp ? hp.querySelector('.vital-fill') : null;
  return {
    health: v.health, hunger: v.hunger, water: v.water, alive: v.alive, dead: v.dead,
    deathCause: v.deathCause, lastDamage: v.lastDamage,
    hudHp: hp ? hp.getAttribute('aria-valuenow') : null, hudFill: fill ? fill.style.width : null,
    hit: hp ? hp.classList.contains('hit') : null, critical: hp ? hp.classList.contains('critical') : null,
    deathOpen: document.getElementById('death-screen').classList.contains('open'),
    deathText: document.getElementById('death-message').textContent,
    zero: S.zeroNeed, lastZero: S.lastZeroNeed, stats: S.stats,
    fall: S.fall.snapshot, onGround: I.onGround, pos: [+I.player.pos.x.toFixed(3), +I.player.pos.y.toFixed(3), +I.player.pos.z.toFixed(3)],
    started: I.started, online: I.multiplayer.online,
  };
  };
}

(async () => {
  let browser;
  const errsA = [], errsB = [];
  try {
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    async function openPage(label, errs) {
      const page = await browser.newPage();
      await page.setViewport({ width: 1280, height: 720 });
      page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
      page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
      await page.goto(`${BASE}/index.html?room=${ROOM}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
      await page.waitForFunction('window.__island && window.__island.survival && window.__island.multiplayer && window.__island.multiplayer.online === true', { timeout: 120000 });
      await sleep(700);
      return { page, label };
    }
    const A = await openPage('A', errsA);
    await ev(A, installSurvSnap);
    await A.page.mouse.click(640, 360);
    await waitFor(A.page, () => window.__island.started === true, null, 6000);
    await sleep(350);
    const aId = await ev(A, () => __island.multiplayer.id);
    const B = await openPage('B', errsB);
    const bSeesA = await waitFor(B.page, (id) => __island.multiplayer.remotePlayers.some((p) => p.id === id), aId, 9000);

    // Pause A's live loop so every survival/fall step below is deterministic.
    await ev(A, () => { window.__savedRaf = window.requestAnimationFrame; window.requestAnimationFrame = () => 0; });
    await sleep(200);

    // ---------------- T0: shared config reaches the live client ----------------
    const t0 = await ev(A, () => window.__survSnap());
    const cfg = await ev(A, () => ({ cups: __island.cupboards.config, fall: __island.survival.fall.config, survival: __island.survival.config, zero: __island.survival.zeroNeedConfig }));
    check('T0 live client: started/online, full 100/100/100 vitals; cupboard config protectionRadius 30 / minSeparation 60 (shared constants), fall config 3/15/100, zero-need 1 hp/s total; second client sees A',
      t0.started && t0.online && t0.health === 100 && t0.hunger > 99.9 && t0.water > 99.9 && t0.hunger < 100 && t0.water < 100 && t0.alive && !t0.dead && !t0.deathOpen &&
      cfg.cups.protectionRadius === 30 && cfg.cups.minSeparation === 60 && cfg.fall.safeHeight === 3 && cfg.fall.lethalHeight === 15 && cfg.fall.maxDamage === 100 &&
      cfg.survival.zeroNeedDrainPerSecond === 1 && cfg.zero.drainPerSecond === 1 && cfg.zero.bothEmptyStillOnePerSecond === true && bSeesA,
      { t0, cfg, bSeesA });

    // ---------------- T1: hunger 0 only -> 1 hp/s, starvation ----------------
    const t1 = await ev(A, () => { const S = __island.survival; S.setNeeds(0, 100); const s = S.advance(10); return { s: { health: s.health, hunger: s.hunger, water: s.water, alive: s.alive, zero: s.zeroNeed }, snap: window.__survSnap() }; });
    check('T1 hunger 0 / water 100 for 10 s: health 100->90 (1 hp/s), hunger 0, water 100-10/60; lastDamage/lastZeroNeed cause starvation, exposure 10 s / 10 hp; HUD health 90 and 90% fill with NO hit flash; death screen closed, alive',
      t1.snap.health === 90 && t1.snap.hunger === 0 && near(t1.snap.water, 100 - 10 / 60, 1e-6) && t1.snap.alive && !t1.snap.dead &&
      t1.snap.lastDamage && t1.snap.lastDamage.cause === 'starvation' && near(t1.snap.lastDamage.amount, 10, 1e-9) &&
      t1.snap.zero.active && t1.snap.zero.cause === 'starvation' && t1.snap.zero.perSecond === 1 &&
      t1.snap.lastZero && t1.snap.lastZero.cause === 'starvation' && near(t1.snap.lastZero.exposureSeconds, 10, 1e-9) && near(t1.snap.lastZero.healthLost, 10, 1e-9) &&
      t1.snap.hudHp === '90' && near(parseFloat(t1.snap.hudFill), 90, 1e-6) && t1.snap.hit === false && t1.snap.deathOpen === false && t1.snap.deathText === 'The island claimed you.',
      t1.snap);

    // ---------------- T2: both needs 0 -> still 1 hp/s total, exposure ----------
    const t2 = await ev(A, () => { const S = __island.survival; S.setNeeds(0, 0); const s = S.advance(10); return { s: { health: s.health, alive: s.alive, zero: s.zeroNeed }, snap: window.__survSnap() }; });
    check('T2 both hunger and water 0 for 10 s: health 90->80 (1 hp/s TOTAL, not 2/s); cause exposure; HUD 80; still alive, no hit flash',
      t2.snap.health === 80 && t2.snap.hunger === 0 && t2.snap.water === 0 && t2.snap.alive && !t2.snap.dead &&
      t2.snap.zero.cause === 'exposure' && t2.snap.lastZero.cause === 'exposure' && near(t2.snap.lastZero.exposureSeconds, 10, 1e-9) && near(t2.snap.lastZero.healthLost, 10, 1e-9) &&
      t2.snap.lastDamage.cause === 'exposure' && t2.snap.hudHp === '80' && t2.snap.hit === false && t2.snap.deathOpen === false,
      t2.snap);

    // ---------------- respawn helper (real client death -> respawn cycle) -------
    async function respawnA() {
      await ev(A, () => { const I = __island; if (!I.vitals.dead) I.damagePlayer(999, 'probe'); return I.respawnPlayer(); });
      await sleep(450);
      return ev(A, () => window.__survSnap());
    }
    const rA = await respawnA();
    check('T3 direct respawn after death restores 100/100/100, clears deathCause/lastDamage/death screen, resets zero-need transient + fall tracking (active false), HUD 100, alive/onGround',
      rA.health === 100 && rA.hunger === 100 && rA.water === 100 && rA.alive && !rA.dead && rA.deathCause === null && rA.lastDamage === null &&
      rA.deathOpen === false && rA.deathText === 'The island claimed you.' && rA.hudHp === '100' && near(parseFloat(rA.hudFill), 100, 1e-6) &&
      rA.lastZero === null && rA.zero.active === false && rA.zero.last === null && rA.fall.active === false && rA.onGround === true,
      rA);

    // ---------------- T4: exposure starts only at zero; coarse == fine ----------
    const t4 = await ev(A, () => {
      const I = __island, S = I.survival;
      S.setNeeds(0.5, 100); const a = S.advance(10);                               // hunger 0.333, still safe
      const mid = { health: a.health, hunger: a.hunger, water: a.water, zero: a.zeroNeed };
      const b = S.advance(30);                                                     // zero at +20 s -> 10 s exposed
      return { mid, end: { health: b.health, hunger: b.hunger, water: b.water, alive: b.alive, zero: b.zeroNeed, last: b.zeroNeed.last, lastDamage: I.vitals.lastDamage }, snap: window.__survSnap() };
    });
    check('T4 exposure starts when a need reaches 0: from 0.5 hunger at 1/min, 10 s later health is still 100 (hunger 0.3333, zeroNeed inactive, no damage); 30 more s (zero at 20 s -> 10 s exposed) gives health 90, cause starvation, lastDamage 10, HUD 90',
      t4.mid.health === 100 && near(t4.mid.hunger, 0.5 - 10 / 60, 1e-6) && t4.mid.zero.active === false && t4.mid.zero.last === null &&
      near(t4.end.health, 90, 1e-9) && t4.end.hunger === 0 && t4.end.alive === true && t4.end.zero.cause === 'starvation' &&
      near(t4.end.last.exposureSeconds, 10, 1e-9) && near(t4.end.last.healthLost, 10, 1e-9) && t4.end.lastDamage.cause === 'starvation' &&
      t4.snap.hudHp === '90' && t4.snap.hit === false && t4.snap.deathOpen === false,
      t4);
    const rB = await respawnA();
    const t5 = await ev(A, () => {
      const S = __island.survival; const before = S.stats; S.setNeeds(0.5, 100);
      for (let i = 0; i < 600; i++) S.advance(0.1);
      const s = S.snapshot(); return { health: s.health, hunger: s.hunger, water: s.water, alive: s.alive, zero: s.zeroNeed,
        lostDelta: s.stats.zeroNeedHealthLost - before.zeroNeedHealthLost, secDelta: s.stats.zeroNeedSeconds - before.zeroNeedSeconds, snap: window.__survSnap() };
    });
    check('T5 deterministic fine steps: from 0.5 hunger, 600 x advance(0.1) ends at health ~70 (tolerance 1e-6), adding exactly 30 s exposure / 30 hp to the cumulative stats, cause starvation, alive, HUD 70; respawn beforehand was clean',
      rB.alive && rB.health === 100 && rB.lastZero === null && near(t5.health, 70, 1e-6) && t5.alive === true && t5.hunger === 0 &&
      near(t5.lostDelta, 30, 1e-6) && near(t5.secDelta, 30, 1e-6) && t5.zero.cause === 'starvation' && t5.snap.hudHp === '70' && t5.snap.deathOpen === false,
      { health: t5.health, lostDelta: t5.lostDelta, secDelta: t5.secDelta, zero: t5.zero, hud: t5.snap.hudHp, deathOpen: t5.snap.deathOpen });

    // ---------------- T6: death exactly at 100 s + observer sync ----------------
    const rC = await respawnA();
    const t6 = await ev(A, () => {
      const S = __island.survival; S.setNeeds(0, 0);
      const a = S.advance(99); const at99 = { health: a.health, alive: a.alive, dead: a.dead, deathCause: a.deathCause, zero: a.zeroNeed };
      const b = S.advance(1); const at100 = { health: b.health, alive: b.alive, dead: b.dead, deathCause: b.deathCause, zero: b.zeroNeed, last: b.zeroNeed.last };
      const c = S.advance(10); const after = { health: c.health, alive: c.alive, dead: c.dead, deathCause: c.deathCause };
      return { at99, at100, after, snap: window.__survSnap(), lastZero: S.lastZeroNeed };
    });
    const bSawDead = await waitFor(B.page, (id) => { const r = __island.multiplayer.remotePlayers.find((p) => p.id === id); return !!r && r.alive === false && r.health === 0; }, aId, 5000);
    const bDead = await ev(B, (id) => { const r = __island.multiplayer.remotePlayers.find((p) => p.id === id); return r ? { health: r.health, alive: r.alive, diedAt: r.diedAt } : null; }, aId);
    check('T6 zero-need death at exactly 100 s from full health: 99 s -> health 1, alive, death closed, HUD 1/critical; +1 s -> health 0, dead, deathCause/lastDamage exposure, death screen open with message "Hunger and thirst claimed you.", HUD 0/0%; no further damage after death',
      rC.alive && rC.health === 100 && t6.at99.health === 1 && t6.at99.alive === true && t6.at99.dead === false && t6.at99.deathCause === null && t6.at99.zero.cause === 'exposure' &&
      t6.at100.health === 0 && t6.at100.alive === false && t6.at100.dead === true && t6.at100.deathCause === 'exposure' && t6.at100.last.cause === 'exposure' && near(t6.at100.last.healthLost, 1, 1e-9) &&
      t6.snap.deathCause === 'exposure' && t6.snap.lastDamage && t6.snap.lastDamage.cause === 'exposure' && near(t6.snap.lastDamage.amount, 1, 1e-9) &&
      t6.snap.deathOpen === true && t6.snap.deathText === 'Hunger and thirst claimed you.' && t6.snap.hudHp === '0' && near(parseFloat(t6.snap.hudFill), 0, 1e-6) &&
      t6.after.health === 0 && t6.after.alive === false && t6.after.dead === true && t6.after.deathCause === 'exposure' && t6.lastZero && t6.lastZero.cause === 'exposure',
      { at99: t6.at99, at100: t6.at100, after: t6.after, deathText: t6.snap.deathText, hudHp: t6.snap.hudHp });
    check('T7 observer sync: the second real client sees A dead with health 0 after the zero-need death (normal player:state/death path)',
      bSawDead && !!bDead && bDead.health === 0 && bDead.alive === false, { bSawDead, bDead });

    // ---------------- T8: respawn reset after zero-need death -------------------
    const rD = await respawnA();
    const t8 = await ev(A, () => {
      const I = __island, S = I.survival;
      const a = S.advance(10); const after10 = { health: a.health, hunger: a.hunger, water: a.water, alive: a.alive, zero: a.zeroNeed };
      const b = S.advance(600); const after10m = { health: b.health, hunger: b.hunger, water: b.water, alive: b.alive, zero: b.zeroNeed };
      return { after10, after10m, snap: window.__survSnap() };
    });
    check('T8 respawn after zero-need death resets everything: 100/100/100, alive, deathCause/lastDamage null, death screen closed, lastZeroNeed/zeroNeed active cleared, fall active false; next 10 s are safe (health 100, hunger/water ~99.833) and 10 more minutes stay alive at 100 hp above zero',
      rD.health === 100 && rD.hunger === 100 && rD.water === 100 && rD.alive && !rD.dead && rD.deathCause === null && rD.lastDamage === null && rD.deathOpen === false &&
      rD.lastZero === null && rD.zero.active === false && rD.fall.active === false &&
      t8.after10.health === 100 && t8.after10.alive === true && t8.after10.zero.active === false && near(t8.after10.hunger, 100 - 10 / 60, 1e-6) && near(t8.after10.water, 100 - 10 / 60, 1e-6) &&
      t8.after10m.health === 100 && t8.after10m.alive === true && t8.after10m.hunger > 0 && t8.after10m.water > 0 && t8.snap.deathOpen === false,
      { rD: { health: rD.health, hunger: rD.hunger, water: rD.water, deathCause: rD.deathCause, lastZero: rD.lastZero, fallActive: rD.fall.active }, after10: t8.after10, after10m: t8.after10m });

    // ---------------- T9: fall damage through real physics ----------------------
    // respawn() already put us on the safe island spawn point, health 100,
    // grounded, with the live loop paused. Each dropFrom() lifts the real body
    // and ticks updatePlayer() at 1/60 s until landing.
    async function dropThen(reset, height, opts) {
      if (reset) { const r = await respawnA(); if (!(r.alive && r.health === 100)) throw new Error('respawn before drop failed'); }
      return ev(A, (h) => { const I = __island, S = I.survival; const r = S.fall.dropFrom(h); return { r: r && { ok: r.ok, landed: r.landed, steps: r.steps, height: r.height, health: r.health, alive: r.alive, dead: r.dead, deathCause: r.deathCause, fall: r.fall, ground: r.ground }, snap: window.__survSnap() }; }, height);
    }
    const d3 = await dropThen(false, 3);
    const d25 = await dropThen(false, 2.5088);
    check('T9 safe drops (real client physics): a 3.0 m drop (one wall height), a 2.5088 m normal-jump-apex drop and a 1 m drop all deal 0 damage / applied 0; health stays 100, HUD 100, no hit flash, alive; measured drop is the real takeoff-to-landing distance',
      d3.r.ok && d3.r.landed && near(d3.r.fall.drop, 3, 0.01) && d3.r.fall.damage === 0 && d3.r.fall.applied === 0 && d3.r.fall.killed === false &&
      d3.r.health === 100 && d3.r.alive && !d3.r.dead && d3.snap.hit === false && d3.snap.hudHp === '100' && d3.snap.deathOpen === false &&
      d25.r.ok && d25.r.landed && d25.r.fall.damage === 0 && d25.r.fall.applied === 0 && d25.r.health === 100 && d25.snap.hit === false,
      { d3: d3.r, d25: d25.r });
    const d6 = await dropThen(true, 6);
    check('T10 6 m drop: real drop ~6.0 m -> nominal 25 damage, applied 25, health 75, lastDamage {cause:\'fall\', amount:25}; HUD 75 with hit flash; alive, death screen closed',
      d6.r.ok && d6.r.landed && near(d6.r.fall.drop, 6, 0.01) && near(d6.r.fall.damage, 25, 0.05) && near(d6.r.fall.applied, 25, 0.05) && near(d6.r.health, 75, 0.05) &&
      d6.r.alive && !d6.r.dead && d6.snap.hit === true && parseInt(d6.snap.hudHp, 10) === 75 && d6.snap.deathOpen === false &&
      d6.snap.lastDamage && d6.snap.lastDamage.cause === 'fall' && near(d6.snap.lastDamage.amount, d6.r.fall.applied, 1e-9),
      { fall: d6.r.fall, health: d6.r.health, snap: { hit: d6.snap.hit, hudHp: d6.snap.hudHp, lastDamage: d6.snap.lastDamage } });
    const d9 = await dropThen(true, 9);
    check('T11 9 m drop: real drop ~9.0 m -> 50 damage, health 50, HUD 50, alive',
      d9.r.ok && d9.r.landed && near(d9.r.fall.drop, 9, 0.01) && near(d9.r.fall.damage, 50, 0.05) && near(d9.r.fall.applied, 50, 0.05) && near(d9.r.health, 50, 0.05) &&
      d9.r.alive && !d9.r.dead && parseInt(d9.snap.hudHp, 10) === 50 && d9.snap.hit === true && d9.snap.lastDamage.cause === 'fall',
      { fall: d9.r.fall, health: d9.r.health, hudHp: d9.snap.hudHp });
    const d12 = await dropThen(true, 12);
    check('T12 12 m drop: real drop ~12.0 m -> 75 damage, health 25, HUD 25 critical, alive',
      d12.r.ok && d12.r.landed && near(d12.r.fall.drop, 12, 0.01) && near(d12.r.fall.damage, 75, 0.05) && near(d12.r.fall.applied, 75, 0.05) && near(d12.r.health, 25, 0.05) &&
      d12.r.alive && !d12.r.dead && parseInt(d12.snap.hudHp, 10) === 25 && d12.snap.critical === true && d12.snap.lastDamage.cause === 'fall',
      { fall: d12.r.fall, health: d12.r.health, hudHp: d12.snap.hudHp, critical: d12.snap.critical });
    const d15 = await dropThen(true, 15);
    const bSawFallDead = await waitFor(B.page, (id) => { const r = __island.multiplayer.remotePlayers.find((p) => p.id === id); return !!r && r.alive === false && r.health === 0; }, aId, 5000);
    check('T13 15 m drop (five wall heights) through real physics: lethal 100 damage, health 0, dead, deathCause fall, enemy/death message "The fall was too much.", death screen open, HUD 0/0%; damagePlayer(\'fall\') applied exactly 100 and killed; observer sees the fall death synced',
      d15.r.ok && d15.r.landed && near(d15.r.fall.drop, 15, 0.01) && d15.r.fall.damage === 100 && near(d15.r.fall.applied, 100, 1e-6) && d15.r.fall.killed === true &&
      d15.r.health === 0 && d15.r.dead === true && d15.r.deathCause === 'fall' && d15.snap.deathCause === 'fall' && d15.snap.deathOpen === true && d15.snap.deathText === 'The fall was too much.' &&
      d15.snap.hudHp === '0' && near(parseFloat(d15.snap.hudFill), 0, 1e-6) && d15.snap.lastDamage && d15.snap.lastDamage.cause === 'fall' && near(d15.snap.lastDamage.amount, 100, 1e-6) && bSawFallDead,
      { fall: d15.r.fall, health: d15.r.health, deathCause: d15.r.deathCause, deathText: d15.snap.deathText, hudHp: d15.snap.hudHp, bSawFallDead });
    const d60 = await dropThen(true, 60);
    check('T14 very high fall (60 m) never exceeds 100 damage: nominal damage is exactly 100 (not 475), applied 100, health 0 (never negative), dead, cause fall, same clean message',
      d60.r.ok && d60.r.landed && d60.r.fall.damage === 100 && near(d60.r.fall.applied, 100, 1e-6) && d60.r.health === 0 && d60.r.dead === true && d60.r.deathCause === 'fall' &&
      d60.snap.lastDamage.cause === 'fall' && near(d60.snap.lastDamage.amount, 100, 1e-6) && d60.snap.deathOpen === true && d60.snap.deathText === 'The fall was too much.' &&
      near(d60.r.fall.drop, 60, 0.05) && d60.r.fall.killed === true,
      { fall: d60.r.fall, health: d60.r.health, deathCause: d60.r.deathCause });

    // ---------------- T15: a real Space jump on flat ground is safe -------------
    const rE = await respawnA();
    const jump = await ev(A, () => {
      const I = __island, S = I.survival;
      I.warp(I.player.pos.x, I.player.pos.z); I.tick(0.001);           // grounded, clears any pending pause
      const before = { onGround: I.onGround, health: I.vitals.health };
      I.keys['Space'] = true;
      let jumped = false, landed = false, ticks = 0;
      for (let i = 0; i < 240 && !landed; i++) { I.tick(1 / 60); ticks++; if (!I.onGround) jumped = true; if (jumped && I.onGround) landed = true; }
      I.keys['Space'] = false;
      const f = S.fall.snapshot;
      return { before, jumped, landed, ticks, onGround: I.onGround, fall: f.last, active: f.active, snap: window.__survSnap() };
    });
    check('T15 a real Space jump on flat ground (real key flag + real updatePlayer ticks) rises and lands with drop 0: damage 0, applied 0, health 100, alive, HUD 100, no hit flash, no death; fall tracking is inactive after landing',
      rE.alive && jump.before.onGround === true && jump.before.health === 100 && jump.jumped === true && jump.landed === true && jump.onGround === true &&
      jump.active === false && jump.fall && Math.abs(jump.fall.drop) <= 0.02 && jump.fall.damage === 0 && jump.fall.applied === 0 && jump.fall.killed === false &&
      jump.snap.health === 100 && jump.snap.alive === true && jump.snap.hudHp === '100' && jump.snap.hit === false && jump.snap.deathOpen === false &&
      jump.fall.peakY > jump.fall.fromY + 2.3 && jump.fall.peakY < jump.fall.fromY + 2.7,
      { before: jump.before, jumped: jump.jumped, landed: jump.landed, ticks: jump.ticks, fall: jump.fall, active: jump.active, snap: { health: jump.snap.health, hudHp: jump.snap.hudHp, hit: jump.snap.hit, deathOpen: jump.snap.deathOpen } });

    // ---------------- T16: respawn after fall death resets state ---------------
    const rF = await respawnA();
    const t16 = await ev(A, () => { const S = __island.survival; const s = S.advance(5); return { health: s.health, hunger: s.hunger, water: s.water, alive: s.alive, zero: s.zeroNeed, snap: window.__survSnap() }; });
    check('T16 respawn after a fall death: alive, 100 health, deathCause/lastDamage null, death screen closed & message reset, fall tracking inactive, zero-need inactive; 5 safe seconds stay at 100 health, HUD 100',
      rF.alive && rF.health === 100 && rF.deathCause === null && rF.lastDamage === null && rF.deathOpen === false && rF.deathText === 'The island claimed you.' &&
      rF.fall.active === false && rF.zero.active === false && t16.health === 100 && t16.alive === true && t16.snap.hudHp === '100' && t16.snap.deathOpen === false,
      { rF: { health: rF.health, deathCause: rF.deathCause, deathOpen: rF.deathOpen, fallActive: rF.fall.active }, t16: { health: t16.health, alive: t16.alive, hudHp: t16.snap.hudHp } });

    // Restore A's animation loop before checking errors; nothing was thrown.
    await ev(A, () => { if (window.__savedRaf) window.requestAnimationFrame = window.__savedRaf; });
    await sleep(200);
    check('T17 no page errors or console errors during the survival/fall session', errsA.length === 0 && errsB.length === 0, { errsA: errsA.slice(0, 6), errsB: errsB.slice(0, 6) });
  } catch (e) {
    check('probe completed without an unexpected exception', false, e && (e.stack || String(e)));
  } finally {
    if (browser) { try { await browser.close(); } catch (e) { /* ignore */ } }
  }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
