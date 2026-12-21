'use strict';
// Phase 6 fire-discipline slice: tactical reloads draw real rounds from the
// fighter's physical inventory reserve (partial reloads allowed, no reserve →
// out_of_ammo, no invented bullets); taking a real hit adds a damage-sized aim
// flinch that scales deterministic shot error for a short window. Run:
//   node dbg/tactics_fire_discipline_unit.js
const { Room } = require('../server/room');
const config = require('../server/config');
const { countInventory, addInventory } = require('../server/agents/actions');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(e); } })())); }
const flat = () => 0;
function setup(name) {
  const r = new Room(name); clearInterval(r.timer); r.broadcast = () => {};
  r.enableNavigation({ bounds: { minX: -18, maxX: 18, minZ: -12, maxZ: 12 }, cell: 1.5, heightAt: flat, agentRadius: 0.36, obstacles: [] });
  r.enableWorldView({ heightAt: flat, perceptionRange: 40 });
  r.spawnBot({ id: 'bot-blue', name: 'Blue', teamId: 'blue', position: [0, 0, 0], loadout: { tool: 'rifle', items: [{ id: 'rifle', count: 1 }, { id: 'pickaxe', count: 1 }] } });
  r.spawnBot({ id: 'bot-red', name: 'Red', teamId: 'red', position: [8, 0, 0], loadout: { tool: 'rifle', items: [{ id: 'rifle', count: 1 }] } });
  return r;
}
// Angle between the bot's actual look direction (yaw/pitch) and the exact
// no-error body aim point the tactics aimer targets (target.y + 1.1).
function deviationDeg(p, target) {
  const dx = target.x - p.x, dy = target.y + 1.1 - (p.y + config.ARROW_EYE_HEIGHT), dz = target.z - p.z;
  const L = Math.hypot(dx, dy, dz) || 1, cp = Math.cos(p.pitch);
  const vx = -Math.sin(p.yaw) * cp, vy = Math.sin(p.pitch), vz = -Math.cos(p.yaw) * cp;
  const dot = Math.max(-1, Math.min(1, (vx * dx + vy * dy + vz * dz) / L));
  return Math.acos(dot) * 180 / Math.PI;
}
const near = (a, b, eps) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
// The room's authoritative gun cadence uses Date.now wall time; the probe
// drives simulated milliseconds, so pin Date.now to the same simulated clock.
let FAKE = 0; const REAL_DATE_NOW = Date.now;

(async () => {
  try {
    Date.now = () => FAKE;
    // ---- A. finite reserve ammo on tactical reloads -----------------------
    {
      const r = setup('tactics_ammo_reserve'); const t = r.enableTactics({ reactionMs: 0, aimErrorDeg: 0, reloadMs: 2500 });
      const red = r.world.players.get('bot-red'); red.health = 100000;
      const rec = r.agents.get('bot-blue'); addInventory(rec, 'rifle_bullets', 20);
      const reg = t.register('bot-blue', { weapon: 'rifle', reactionMs: 0, aimErrorDeg: 0 });
      FAKE = 1000; r.agents.tick(1000, 0.05);
      let s = t.get('bot-blue');
      check('A1 registration starts with the full 16-round magazine; the first real shot consumes only the magazine (not the 20-round physical inventory reserve)',
        reg.ok && s.magazine === 15 && s.shots === 1 && s.hits === 1 && s.status === 'engaged' && countInventory(rec, 'rifle_bullets') === 20 && red.health === 100000 - 20 && s.reloads === 0,
        { s, reserve: countInventory(rec, 'rifle_bullets'), red: red.health });
      let reloadStartNow = null, reloadStartShots = 0, insideReload = null, afterFirstReload = null, outNow = null;
      for (let now = 1050; now <= 80000; now += 50) {
        FAKE = now; r.agents.tick(now, 0.05); s = t.get('bot-blue');
        if (reloadStartNow === null && s.status === 'reloading') { reloadStartNow = now; reloadStartShots = s.shots; }
        if (now === 7000) insideReload = { shots: s.shots, magazine: s.magazine, reserve: countInventory(rec, 'rifle_bullets'), status: s.status };
        if (afterFirstReload === null && s.shots === 17) afterFirstReload = { now, magazine: s.magazine, reserve: countInventory(rec, 'rifle_bullets'), status: s.status, roundsLoaded: s.roundsLoaded };
        if (s.status === 'out_of_ammo') { outNow = now; break; }
      }
      check('A2 after the 16th shot the fighter enters a real 2500 ms reload: inside that window no shot is invented, magazine stays 0 and the inventory reserve is not consumed yet',
        reloadStartNow !== null && reloadStartShots === 16 && insideReload && insideReload.shots === 16 && insideReload.magazine === 0 && insideReload.reserve === 20 && insideReload.status === 'reloading',
        { reloadStartNow, reloadStartShots, insideReload });
      check('A3 reload completion at +2500 ms physically draws 16 rounds from the 20-round inventory reserve into the magazine (reserve 20→4, roundsLoaded 16) and firing resumes from the freshly loaded magazine on the same tick (17th shot → magazine 15)',
        afterFirstReload && afterFirstReload.now === reloadStartNow + 2500 && afterFirstReload.magazine === 15 && afterFirstReload.reserve === 4 && afterFirstReload.roundsLoaded === 16 && afterFirstReload.status === 'engaged',
        { reloadStartNow, afterFirstReload });
      s = t.get('bot-blue');
      check('A4 with the reserve exhausted the third reload is a dry reload: no magazine is filled, status reports out_of_ammo, and exactly 36 real shots were fired from 16 initial + 16 reloaded + 4 partial rounds (reserve 20 fully consumed)',
        outNow !== null && s.status === 'out_of_ammo' && s.magazine === 0 && s.shots === 36 && s.reloads === 3 && s.roundsLoaded === 20 && s.dryReloads === 1 && t.stats.reloads === 3 && t.stats.roundsLoaded === 20 && t.stats.dryReloads === 1 && countInventory(rec, 'rifle_bullets') === 0 && red.health === 100000 - 36 * 20,
        { outNow, s, reserve: countInventory(rec, 'rifle_bullets'), red: red.health, stats: t.stats });
      const shotsBefore = s.shots;
      for (const now of [outNow + 500, outNow + 2000, outNow + 6000]) { FAKE = now; r.agents.tick(now, 0.05); }
      s = t.get('bot-blue');
      check('A5 an out_of_ammo fighter stays empty: no more shots are invented over 6 s of further combat ticks and the target health is unchanged',
        s.shots === shotsBefore && s.shots === 36 && s.status === 'out_of_ammo' && s.magazine === 0 && red.health === 100000 - 36 * 20 && t.stats.shots === 36, { s, red: red.health });
      // Real rearm: put 5 real rounds in the bot's inventory; the fighter should reload them from reserve.
      addInventory(rec, 'rifle_bullets', 5);
      let rearmedShot = null;
      for (let now = outNow + 6100; now <= outNow + 20000; now += 50) {
        FAKE = now; r.agents.tick(now, 0.05); s = t.get('bot-blue');
        if (s.shots === 37) { rearmedShot = { now, magazine: s.magazine, reserve: countInventory(rec, 'rifle_bullets'), status: s.status, roundsLoaded: s.roundsLoaded }; break; }
      }
      check('A6 adding 5 real rounds to the bot inventory lets the out_of_ammo fighter run a fresh 2500 ms reload from that reserve and fire again (37th shot, magazine 4, reserve 0, roundsLoaded 25)',
        rearmedShot && rearmedShot.magazine === 4 && rearmedShot.reserve === 0 && rearmedShot.status === 'engaged' && rearmedShot.roundsLoaded === 25 && t.get('bot-blue').shots === 37,
        { rearmedShot, state: t.get('bot-blue') });
    }

    // ---- B. damage-sensitive aim flinch -------------------------------------
    {
      const mk = (name) => {
        const r = setup(name); r.world.players.get('bot-red').health = 100000;
        const t = r.enableTactics({ reactionMs: 0, aimErrorDeg: 6, flinchMs: 450 });
        t.register('bot-blue', { weapon: 'rifle', reactionMs: 0, aimErrorDeg: 6 });
        return { r, t };
      };
      // Control: no damage, same shot indices/timing.
      const ctl = mk('tactics_flinch_control'), ctlDevs = [], ctlShots = [];
      for (const now of [1000, 1300, 1600, 1900]) {
        FAKE = now; ctl.r.agents.tick(now, 0.05); const cs = ctl.t.get('bot-blue');
        if (cs.shots > ctlDevs.length) { ctlDevs.push(deviationDeg(ctl.r.agents.get('bot-blue').player, ctl.r.world.players.get('bot-red'))); ctlShots.push(cs.shots); }
      }
      check('B0 control room: four shots at 1000/1300/1600/1900 ms with deterministic 6-degree error spread (no damage, no flinch)', ctlShots.join(',') === '1,2,3,4' && ctlDevs.every((d) => d > 0.01 && d < 12) && ctl.t.get('bot-blue').flinchUntil === 0 && ctl.t.stats.flinches === 0, { ctlDevs, ctlShots });

      const fl = mk('tactics_flinch_hit'), flDevs = [];
      FAKE = 1000; fl.r.agents.tick(1000, 0.05);
      flDevs.push(deviationDeg(fl.r.agents.get('bot-blue').player, fl.r.world.players.get('bot-red')));
      FAKE = 1250; const shot = fl.r.botFireGun('bot-red', { targetId: 'bot-blue', weapon: 'rifle' });
      const blueRec = fl.r.agents.get('bot-blue'); const blue = blueRec.player;
      FAKE = 1250; fl.r.agents.tick(1250, 0.05);
      let fs = fl.t.get('bot-blue');
      check('B1 a real 20-damage body hit (health 100→80) starts a 450 ms flinch window scaled by damage: flinchDmg 20, flinchErrorScale 2, flinchUntil 1700, one flinch recorded; no extra shot is fired before the 300 ms weapon interval',
        shot.accepted && shot.hit && shot.damage === 20 && blue.health === 80 && fs.flinchDmg === 20 && fs.flinchErrorScale === 2 && fs.flinchUntil === 1700 && fs.shots === 1 && fs.magazine === 15 && fl.t.stats.flinches === 1,
        { shot, fs });
      for (const now of [1300, 1600, 1900]) {
        FAKE = now; fl.r.agents.tick(now, 0.05); const s2 = fl.t.get('bot-blue');
        if (s2.shots === flDevs.length + 1) flDevs.push(deviationDeg(fl.r.agents.get('bot-blue').player, fl.r.world.players.get('bot-red')));
      }
      check('B2 during the flinch window (shots 2 at 1300 ms and 3 at 1600 ms) the actual deterministic aim deviation is doubled versus the identical control shots (within spherical rounding, ratio ≈2); after expiry shot 4 at 1900 ms returns to the exact control deviation and no second flinch occurred',
        flDevs.length === 4 && near(flDevs[1] / ctlDevs[1], 2, 0.01) && near(flDevs[2] / ctlDevs[2], 2, 0.01) && near(flDevs[3], ctlDevs[3], 1e-6) && near(flDevs[0], ctlDevs[0], 1e-6) && fl.t.get('bot-blue').shots === 4 && fl.t.stats.flinches === 1,
        { flDevs, ctlDevs, ratios: flDevs.map((d, i) => d / ctlDevs[i]), state: fl.t.get('bot-blue') });
    }
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  Date.now = REAL_DATE_NOW;
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
