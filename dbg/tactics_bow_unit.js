'use strict';
// Phase 6 bow fighters: TacticalRuntime.register accepts a bot holding a real
// bow; the fighter aims ballistically with the same deterministic reaction /
// aim error as firearms, launches authoritative arrows via Room.botFireArrow,
// and nocks each shot from physical inventory `arrow` items through the real
// reload path (dry → out_of_ammo, no invented arrows). Run:
//   node dbg/tactics_bow_unit.js
const { Room } = require('../server/room');
const { countInventory } = require('../server/agents/actions');
const config = require('../server/config');
const checks = [];
function check(name, ok, detail) { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(e); } })())); }

(async () => {
  try {
    const r = new Room('tactics_bow_unit'); clearInterval(r.timer); r.broadcast = () => {};
    r.enableWorldView({ heightAt: () => 0, perceptionRange: 40 });
    r.spawnBot({ id: 'bot-archer', name: 'Archer', teamId: 'blue', position: [0, 0, 0], loadout: { tool: 'bow', items: [{ id: 'bow', count: 1 }, { id: 'arrow', count: 3 }] } });
    r.spawnBot({ id: 'bot-target', name: 'Target', teamId: 'red', position: [8, 0, 0], loadout: { tool: 'rifle', items: [{ id: 'rifle', count: 1 }] } });
    const target = r.world.players.get('bot-target'); target.health = 100000;
    const t = r.enableTactics({ reactionMs: 0, aimErrorDeg: 0, bowReloadMs: 900 });
    const reg = t.register('bot-archer', { weapon: 'bow', reactionMs: 0, aimErrorDeg: 0 });
    const rec = r.agents.get('bot-archer');
    check('B1 register accepts a fighter holding a real bow (bow in inventory), equips it as the authoritative tool, starts with one nocked arrow in the magazine and leaves the 3 physical inventory arrows untouched; a non-weapon item is still rejected',
      reg.ok === true && t.get('bot-archer').weapon === 'bow' && rec.player.tool === 'bow' && t.get('bot-archer').magazine === 1 && countInventory(rec, 'arrow') === 3 && t.register('bot-target', { weapon: 'pickaxe' }).ok === false && t.get('bot-target') === null,
      { reg, weapon: t.get('bot-archer').weapon, tool: rec.player.tool, arrows: countInventory(rec, 'arrow') });
    const realNow = Date.now; let fake = 1000; Date.now = () => fake; r.lastTick = fake;
    try {
      r.tick();
      let s = t.get('bot-archer');
      check('B2 first tactical tick with a visible hostile launches a real authoritative arrow through Room.botFireArrow (one arrow record in world.arrows with bow origin, deterministic aim), counts one shot, empties the single-arrow magazine and starts the 900 ms bow nock/reload',
        s.shots === 1 && s.magazine === 0 && s.status === 'reloading' && s.reloadUntil === 1900 && r.world.arrows.size === 1 && countInventory(rec, 'arrow') === 3 && s.lastShotAt === 1000 && t.stats.shots === 1,
        { s, arrows: r.world.arrows.size, inv: rec.inventory.filter(Boolean) });
      let hitAt = null;
      for (let i = 0; i < 40 && hitAt === null; i++) { fake += 50; r.lastTick = fake; r.tick(); if (target.health < 100000) hitAt = fake; }
      const firstArrowDamage = 100000 - target.health;
      check('B3 the simulated arrow really flies and hits the hostile: target health drops from 100000 by real arrow body damage (1..100) within 2 s of simulated flight; the archer cannot fire again before the 900 ms nock completes',
        hitAt !== null && firstArrowDamage > 0 && firstArrowDamage <= 100 && t.get('bot-archer').shots === 1 && countInventory(rec, 'arrow') === 3,
        { hitAt, targetHealth: target.health, firstArrowDamage, shots: t.get('bot-archer').shots });
      // Run the bow through its whole 3-arrow reserve: shot 1 at 1000, reload at 1900 nocks from inventory (3→2) and fires shot 2, ...
      for (let i = 0; i < 120 && t.get('bot-archer').status !== 'out_of_ammo'; i++) { fake += 50; r.lastTick = fake; r.tick(); }
      s = t.get('bot-archer');
      const damageAtEmpty = 100000 - target.health;
      check('B4 every later shot nocks a real inventory arrow at the end of the 900 ms reload (inventory 3→2→1→0, roundsLoaded 3) and fires again; with no arrows left the next reload is dry → out_of_ammo after exactly 4 shots (1 starting nocked + 3 loaded), magazine 0, dryReloads 1',
        s.shots === 4 && s.status === 'out_of_ammo' && s.magazine === 0 && s.reloads === 4 && s.roundsLoaded === 3 && s.dryReloads === 1 && countInventory(rec, 'arrow') === 0 && t.stats.shots === 4 && t.stats.roundsLoaded === 3 && t.stats.dryReloads === 1,
        { s, inv: rec.inventory.filter(Boolean), stats: t.stats });
      const shotsAtEmpty = s.shots, shots2 = t.stats.shots;
      for (let i = 0; i < 30; i++) { fake += 50; r.lastTick = fake; r.tick(); }
      check('B5 an out-of-ammo bow fighter invents no arrows: after 1.5 s of further combat ticks shots and the arrow-launch count stay at 4, status remains out_of_ammo and the target takes no further damage',
        t.get('bot-archer').shots === shotsAtEmpty && t.stats.shots === shots2 && t.get('bot-archer').status === 'out_of_ammo' && (100000 - target.health) === damageAtEmpty,
        { s: t.get('bot-archer'), targetHealth: target.health, damageAtEmpty });
    } finally { Date.now = realNow; }
  } catch (e) { check('probe completed without unexpected exception', false, e.stack || e); }
  const failed = checks.filter((c) => !c).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
