'use strict';
// Phase 6 fight-balance tuning baseline: TacticalRuntime.balanceSnapshot()
// reports shots-to-kill / time-to-kill per weapon and the active tunables;
// setTuning() changes defaults for future registrations with clamping.
// Run: node dbg/tactics_balance_unit.js
const { Room } = require('../server/room');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(e); } })())); }
const rifle = { tool: 'rifle', items: [{ id: 'rifle', count: 1 }] };

(async () => {
  try {
    const r = new Room('tactics_balance_unit'); clearInterval(r.timer); r.broadcast = () => {};
    r.spawnBot({ id: 'bot-old', name: 'Old', teamId: 'blue', position: [0, 0, 0], loadout: rifle });
    r.spawnBot({ id: 'bot-tuned', name: 'Tuned', teamId: 'blue', position: [2, 0, 0], loadout: rifle });
    const t = r.enableTactics({});
    t.register('bot-old', { weapon: 'rifle' });
    const bs = t.balanceSnapshot();
    check('B1 baseline weapon balance (100 hp target): rifle 20/50 dmg → 5 body shots, TTK 1200 ms; uzi 14/25 → 8 body shots, TTK 700 ms; bow 40/80 → 3 body shots (2×900 ms nock = 1800 ms), headshot 2 shots (900 ms); magazines/ammo ids reported',
      bs.targetHealth === 100 && bs.weapons.rifle.damageBody === 20 && bs.weapons.rifle.shotsBody === 5 && bs.weapons.rifle.timeToKillBodyMs === 1200 && bs.weapons.rifle.shotsHead === 2 && bs.weapons.rifle.timeToKillHeadMs === 300 && bs.weapons.rifle.magazine === 16 && bs.weapons.rifle.ammoId === 'rifle_bullets' &&
      bs.weapons.uzi.damageBody === 14 && bs.weapons.uzi.shotsBody === 8 && bs.weapons.uzi.timeToKillBodyMs === 700 && bs.weapons.uzi.shotsHead === 4 && bs.weapons.uzi.timeToKillHeadMs === 300 && bs.weapons.uzi.magazine === 30 && bs.weapons.uzi.ammoId === '9mm_bullets' &&
      bs.weapons.bow.damageBody === 40 && bs.weapons.bow.shotsBody === 3 && bs.weapons.bow.timeToKillBodyMs === 1800 && bs.weapons.bow.damageHead === 80 && bs.weapons.bow.shotsHead === 2 && bs.weapons.bow.timeToKillHeadMs === 900 && bs.weapons.bow.magazine === 1 && bs.weapons.bow.ammoId === 'arrow',
      bs.weapons);
    check('B2 default tunables snapshot mirrors the live defaults: reaction 280 ms, aim error 2.5°, reload 2500 ms, bowReload 900 ms, flinch 450 ms, suppression radius 2.2 / 1400 ms / ×1.6, retreat health 35, calloutStop 4 m',
      bs.tunables.reactionMs === 280 && bs.tunables.aimErrorDeg === 2.5 && bs.tunables.reloadMs === 2500 && bs.tunables.bowReloadMs === 900 && bs.tunables.flinchMs === 450 && bs.tunables.suppressRadius === 2.2 && bs.tunables.suppressMs === 1400 && bs.tunables.suppressErrorScale === 1.6 && bs.tunables.retreatHealth === 35 && bs.tunables.calloutStop === 4 && bs.tunables.attackRange === 28 && bs.tunables.sightRange === 36,
      bs.tunables);
    const changed = t.setTuning({ aimErrorDeg: 1.5, reactionMs: 150, suppressErrorScale: 9, flinchMs: -5, unknownKey: 42, bowReloadMs: 'NaN' });
    const bs2 = t.balanceSnapshot();
    check('B3 setTuning applies known numeric keys with clamping (suppressErrorScale 9→5, flinchMs −5→0), ignores unknown keys and non-numeric values, and returns the count of applied keys (4)',
      changed === 4 && bs2.tunables.aimErrorDeg === 1.5 && bs2.tunables.reactionMs === 150 && bs2.tunables.suppressErrorScale === 5 && bs2.tunables.flinchMs === 0 && bs2.tunables.bowReloadMs === 900 && bs2.tunables.suppressMs === 1400 && bs2.tunables.unknownKey === undefined,
      { changed, tunables: bs2.tunables });
    t.register('bot-tuned', { weapon: 'rifle' });
    const oldS = t.get('bot-old'), newS = t.get('bot-tuned');
    check('B4 tuning affects future registrations only: bot-tuned registers with the new defaults (reaction 150, aim error 1.5) while bot-old keeps its captured 280 ms / 2.5° settings',
      oldS.reactionMs === 280 && oldS.aimErrorDeg === 2.5 && newS.reactionMs === 150 && newS.aimErrorDeg === 1.5,
      { old: { reactionMs: oldS.reactionMs, aimErrorDeg: oldS.aimErrorDeg }, tuned: { reactionMs: newS.reactionMs, aimErrorDeg: newS.aimErrorDeg } });
    const n2 = t.setTuning({ attackRange: 999 });
    const bs3 = t.balanceSnapshot();
    check('B5 clamped attackRange update to 180 is reflected in the snapshot; setTuning(null / non-object) is a no-op returning 0',
      n2 === 1 && bs3.tunables.attackRange === 180 && t.setTuning(null) === 0 && t.setTuning('x') === 0,
      { n2, attackRange: bs3.tunables.attackRange });
    bs3.weapons.rifle.shotsBody = 999;
    const bs4 = t.balanceSnapshot();
    check('B6 balanceSnapshot returns a detached copy (mutating a snapshot does not change later snapshots); weapon TTK is derived from constants and reports the same 5-shot rifle baseline',
      bs4.weapons.rifle.shotsBody === 5 && bs4.weapons.rifle.timeToKillBodyMs === 1200 && bs.weapons.rifle.shotsBody === 5,
      { after: bs4.weapons.rifle });
    t.setTuning({ bowReloadMs: 1200 });
    const bs5 = t.balanceSnapshot();
    check('B7 tuning the bow nock to 1200 ms changes the derived bow body TTK to 2×1200 = 2400 ms (and headshot 1200 ms) in the next snapshot while rifle/uzi TTK stay at 1200/700 ms',
      bs5.tunables.bowReloadMs === 1200 && bs5.weapons.bow.timeToKillBodyMs === 2400 && bs5.weapons.bow.timeToKillHeadMs === 1200 && bs5.weapons.rifle.timeToKillBodyMs === 1200 && bs5.weapons.uzi.timeToKillBodyMs === 700,
      { bow: bs5.weapons.bow, tunables: { bowReloadMs: bs5.tunables.bowReloadMs } });
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
