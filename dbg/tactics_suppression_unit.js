'use strict';
// Phase 6 cover suppression: a missed gunshot passing within suppressRadius of
// another registered fighter suppresses it for suppressMs; while suppressed
// the target's own deterministic aim error is multiplied by
// suppressErrorScale (then returns to normal after expiry). Run:
//   node dbg/tactics_suppression_unit.js
const { Room } = require('../server/room');
const config = require('../server/config');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(e); } })())); }
const flat = () => 0;
function deviationDeg(p, target) {
  const dx = target.x - p.x, dy = target.y + 1.1 - (p.y + config.ARROW_EYE_HEIGHT), dz = target.z - p.z;
  const L = Math.hypot(dx, dy, dz) || 1, cp = Math.cos(p.pitch);
  const vx = -Math.sin(p.headYaw) * cp, vy = Math.sin(p.pitch), vz = -Math.cos(p.headYaw) * cp;
  return Math.acos(Math.max(-1, Math.min(1, (vx * dx + vy * dy + vz * dz) / L))) * 180 / Math.PI;
}
const near = (a, b, eps) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
let FAKE = 0;

function setup(name) {
  const r = new Room(name); clearInterval(r.timer); r.broadcast = () => {};
  r.enableWorldView({ heightAt: flat, perceptionRange: 40 });
  const rifle = { tool: 'rifle', items: [{ id: 'rifle', count: 1 }] };
  r.spawnBot({ id: 'bot-gunner', name: 'Gunner', teamId: 'blue', position: [0, 0, 0], loadout: rifle });
  r.spawnBot({ id: 'bot-red', name: 'Red', teamId: 'red', position: [8, 0, 0], loadout: rifle });
  r.world.players.get('bot-red').health = 100000; r.world.players.get('bot-gunner').health = 100000;
  const t = r.enableTactics({ reactionMs: 0, aimErrorDeg: 0, suppressRadius: 2.2, suppressMs: 1400, suppressErrorScale: 1.6 });
  t.register('bot-gunner', { weapon: 'rifle', reactionMs: 0, aimErrorDeg: 30 });
  t.register('bot-red', { weapon: 'rifle', reactionMs: 0, aimErrorDeg: 8 });
  return { r, t };
}
function tickAt(w, now) { FAKE = now; w.r.agents.tick(now, 0.05); }
const redDev = (w) => deviationDeg(w.r.agents.get('bot-red').player, w.r.agents.get('bot-gunner').player);

(async () => {
  try {
    Date.now = () => FAKE;
    const sup = setup('tactics_suppression_hit'), ctl = setup('tactics_suppression_control');
    ctl.r.setSquadOrder('bot-gunner', 'hold'); // control: gunner never fires/suppresses
    tickAt(sup, 1000); tickAt(ctl, 1000);
    const rs = sup.t.get('bot-red'), cs = ctl.t.get('bot-red');
    check('S1 a missed gunshot passing near the red fighter suppresses it (suppressRadius 2.2): gunners shot missed (targetHealth unchanged), red.suppressedUntil = 1000+1400, stats.suppressions 1; the control room gunner (hold) fires nothing so red is not suppressed',
      sup.r.world.players.get('bot-red').health === 100000 && rs.suppressedUntil === 2400 && sup.t.stats.suppressions === 1 && cs.suppressedUntil === 0 && ctl.t.stats.suppressions === 0 && sup.t.get('bot-gunner').shots === 1 && sup.t.get('bot-gunner').hits === 0 && ctl.t.get('bot-gunner').shots === 0 && rs.shots === 1 && cs.shots === 1,
      { redHealth: sup.r.world.players.get('bot-red').health, gunnerHits: sup.t.get('bot-gunner').hits, supSuppressions: sup.t.stats.suppressions, rs, cs });
    sup.r.setSquadOrder('bot-gunner', 'hold'); // stop refreshing suppression so it can expire
    const supDevs = [redDev(sup)], ctlDevs = [redDev(ctl)];
    for (const now of [1300, 1600, 1900, 2200, 2500]) {
      tickAt(sup, now); tickAt(ctl, now);
      const ss = sup.t.get('bot-red'), cc = ctl.t.get('bot-red');
      if (ss.shots > supDevs.length) supDevs.push(redDev(sup));
      if (cc.shots > ctlDevs.length) ctlDevs.push(redDev(ctl));
    }
    const ratios = supDevs.map((d, i) => d / ctlDevs[i]);
    check('S2 suppression linearly scales the target own aim error: red fires shots at 1000/1300/1600/1900/2200/2500 ms in both rooms; the first five (now < suppressedUntil 2400) deviate ≈1.6× the identical control shots while shot 6 at 2500 after expiry equals the control deviation; base error is 8°',
      supDevs.length === 6 && ctlDevs.length === 6 && ratios.slice(0, 5).every((r) => near(r, 1.6, 0.01)) && near(ratios[5], 1, 1e-6) && sup.t.get('bot-red').shots === 6 && ctl.t.get('bot-red').shots === 6 && ctlDevs.every((d) => d > 1 && d < 16) && sup.t.get('bot-red').suppressedUntil === 2400 && sup.t.stats.suppressions >= 1,
      { supDevs, ctlDevs, ratios, sup: sup.t.get('bot-red'), ctl: ctl.t.get('bot-red'), stats: sup.t.stats });
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
