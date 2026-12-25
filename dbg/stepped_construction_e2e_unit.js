'use strict';
// Stepped ConstructionRuntime E2E probe — FOUNDATION PHASE (partial coverage).
//
// What this proves deterministically, through the REAL bot construction path
// (fitBlueprintToSite -> stepped blueprint -> createConstructionSite -> normal
// work orders -> ActionRuntime `build` actions -> authoritative foundationTopRule
// & real Wood costs):
//   * a single-storey shed on a rounded hill only fits as a STEPPED base
//     (flat shared level is not player-legal): levels 111111000, two tops
//     1.5 m apart, step walls, two exterior doorways (one added per region);
//   * the ordinary starter bot (rock + torch only, own bootstrap) builds ALL 9
//     stepped foundations across BOTH tops through real `build` actions, with
//     real card-coded costs and zero bad_ground_fit / overlaps_entity failures;
//   * the built records carry the per-foundation tops (10.419 / 11.919) and
//     every adjacent foundation differs by 0 or exactly 1.5 m.
//
// KNOWN LIMITATION (see README "Stepped foundations"): the FULL site does not
// yet complete. After 9 foundations + the first 3 walls the worker ends up at
// terrain height inside a raised foundation footprint (0, 11.0, -2.7) and its
// chest/withdraw + later install orders fail `start_blocked (phase approach)`;
// the run stalls around parts 12/33, slots 2/6. That is tracked in the README
// and is NOT asserted as passing here.
//
// Run: node dbg/stepped_construction_e2e_unit.js   (no server / no browser)
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const construction = require('../server/agents/construction');
const { fitBlueprintToSite } = construction;
const blueprints = require('../server/base-blueprints');
const rules = require('../shared/game-rules');

const hill = (x, z) => 10 + 1.8 * Math.exp(-(((x + 1) * (x + 1)) + ((z - 2) * (z - 2))) / 40);
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 5000); } catch (e) { return String(detail); } })()));
}
function mkRoom(name, heightAt, cats) {
  const r = new Room(name); clearInterval(r.timer);
  r._msgs = []; r.broadcast = (m) => { r._msgs.push(m); };
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt });
  r.enableWorldView({ heightAt, resources: cats.resources, trees: cats.trees, hemp: cats.hemp });
  for (const h of cats.hemp || []) r.world.hemp.set(h.id, { alive: true, x: h.x, y: h.y - 0.025, z: h.z, scale: 1, yaw: h.yaw || 0 });
  if (r.agents.discovery) r.agents.discovery.tick = () => {};
  return r;
}
function spawn(r, id, x, z, items, tool, heightAt) {
  r.spawnBot({ id, name: id, teamId: 'blue', position: [x, heightAt(x, z), z], yaw: 0, loadout: { tool, items: items.map((q) => ({ ...q })) } });
  return r.agents.get(id);
}
function clockBegin() { const real = Date.now; const env = { real, fake: real() }; env.restore = () => { Date.now = real; }; Date.now = () => env.fake; return env; }
function step(r, env, ms = 100) { env.fake += ms; r.lastTick = env.fake - ms; r.tick(); }

(() => {
  // Catalogs exactly like the other construction probes (inside the 56/64 m
  // provisioned radius the bot can perceive): ore, trees and wild hemp.
  const resources = [];
  for (let i = 0; i < 10; i++) { const type = i % 2 === 0 ? 'stone' : 'metal'; const x = 24 + Math.floor(i / 2) * 4, z = -10 + i * 3; resources.push({ id: type + '-' + (92000 + i), type, x, y: hill(x, z), z, radius: 0.66 }); }
  const trees = [];
  for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6, x = -20 * Math.cos(a), z = 8 - 20 * Math.sin(a); trees.push({ index: 200 + i, x, y: hill(x, z), z, radius: 0.8, species: i % 2 }); }
  for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3 + 0.3, x = 28 * Math.cos(a), z = 8 + 28 * Math.sin(a); trees.push({ index: 210 + i, x, y: hill(x, z), z, radius: 0.8, species: i % 2 }); }
  const hemp = [];
  for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4 + 0.35, x = 15 * Math.cos(a), z = 20 + 15 * Math.sin(a); hemp.push({ id: 'hemp-' + (450 + i), x, y: hill(x, z), z, radius: 0.5, scale: 1, yaw: i }); }

  const bp = blueprints.generateBlueprint({ style: 'shed', seed: 'stepped-test' });
  const fit = fitBlueprintToSite(bp, { x: 0, z: 0 }, { sampler: hill });
  check('fitBlueprintToSite on the hill rejects the flat shared level and returns a stepped shed: 2 levels (1.5 m apart), step walls on mixed-level edges and a door per level-region', fit.ok === true && fit.stepped === true && fit.blueprint && fit.blueprint.levels && fit.blueprint.levels.foundation &&
    new Set(Object.values(fit.levels)).size === 2 && Math.abs(Math.max(...Object.values(fit.tops)) - Math.min(...Object.values(fit.tops)) - 1.5) < 1e-6 &&
    fit.blueprint.parts.filter((p) => p.stepWall).length >= 1 && fit.blueprint.entrances.length === 2 && fit.blueprint.parts.filter((p) => p.type === 'wall_doorway').length === 2,
    { ok: fit.ok, stepped: fit.stepped, baseY: fit.baseY, levels: fit.levels, tops: fit.tops, entrances: fit.blueprint && fit.blueprint.entrances.map((e) => e.id) });
  if (!fit.ok || !fit.stepped) { console.log('FAILURES ' + checks.filter((x) => !x).length + '/' + checks.length); process.exit(1); }
  const sb = fit.blueprint;
  const fparts = sb.parts.filter((p) => p.role === 'foundation');
  const expectedTops = [...new Set(Object.values(fit.tops).map((v) => +v.toFixed(3)))].sort((a, b) => a - b);

  const r = mkRoom('stepped_e2e', hill, { resources, trees, hemp });
  const bot = spawn(r, 'stepped-builder', -2, 10, rules.starterInventory(), 'rock', hill);
  r.enableActivities();
  const woodStart = bot.inventory.filter((s) => s && s.id === 'wood').reduce((n, s) => n + s.count, 0);
  const res = r.createConstructionSite({ owner: bot.id, blueprint: sb, placement: fit.placement, sources: { trees: trees.map((t) => t.index), resources: resources.map((x) => x.id), hemp: hemp.map((h) => h.id) }, speed: 2.8 });
  check('createConstructionSite accepts the stepped blueprint and its placement (levels are part of the blueprint; baseY is the level-0 benchmark)', res.ok === true && !!r.agents.constructions.get(res.siteId), res);
  if (!res.ok) { console.log('FAILURES ' + checks.filter((x) => !x).length + '/' + checks.length); process.exit(1); }
  const site = r.agents.constructions.get(res.siteId);
  const env = clockBegin();
  const built = [];
  const origBroadcast = r.broadcast;
  r.broadcast = (m) => { if (m && m.t === 'build:add' && m.type === 'foundation_sq') built.push({ x: m.d.x, z: m.d.z, top: m.d.top, bottom: m.d.bottom }); origBroadcast(m); };
  let tick9 = -1, wallsAt9 = 0;
  try {
    for (let i = 0; i < 2600; i++) {
      step(r, env);
      if (tick9 < 0 && built.length >= fparts.length) { tick9 = i; wallsAt9 = Object.values(site.ledger.parts).filter((p) => p.state === 'installed' && p.role !== 'foundation').length; if (i >= 1560) break; }
    }
  } finally { env.restore(); r.broadcast = origBroadcast; }
  const owned = [...r.world.builds.values()].filter((b) => b.owner === bot.id);
  const fnds = owned.filter((b) => b.type === 'foundation_sq');
  const tops = [...new Set(fnds.map((f) => +f.d.top.toFixed(3)))].sort((a, b) => a - b);
  const installedParts = Object.values(site.ledger.parts).filter((p) => p.state === 'installed');
  // Adjacent foundation tops differ by 0 or exactly one half-wall step.
  const adjBad = [];
  for (let i = 0; i < fparts.length; i++) for (let j = i + 1; j < fparts.length; j++) {
    if (!blueprints.shareEdgeBoundary(fparts[i].d.poly, fparts[j].d.poly)) continue;
    const ta = fnds.find((f) => Math.abs(f.d.x - fparts[i].d.x) < 1e-6 && Math.abs(f.d.z - fparts[i].d.z) < 1e-6);
    const tb = fnds.find((f) => Math.abs(f.d.x - fparts[j].d.x) < 1e-6 && Math.abs(f.d.z - fparts[j].d.z) < 1e-6);
    if (!ta || !tb) { adjBad.push([fparts[i].id, fparts[j].id, 'missing']); continue; }
    const d = Math.abs(ta.d.top - tb.d.top);
    if (!(d < 0.01 || Math.abs(d - 1.5) < 0.01)) adjBad.push([fparts[i].id, fparts[j].id, +d.toFixed(3)]);
  }
  const badFitFailures = site.ledger.failures.filter((f) => f.kind === 'install_part' && (f.reason === 'bad_ground_fit' || f.reason === 'overlaps_entity' || f.reason === 'bad_placement')).length;
  const woodEnd = bot.inventory.filter((s) => s && s.id === 'wood').reduce((n, s) => n + s.count, 0);

  check('the ordinary starter bot builds ALL 9 stepped foundations across BOTH tops through real ConstructionRuntime orders + ActionRuntime build actions (real bootstrap, real Wood costs, zero bad_ground_fit/overlaps_entity refusals)', tick9 >= 0 && fnds.length === fparts.length && JSON.stringify(tops) === JSON.stringify(expectedTops) && expectedTops.length === 2 &&
    adjBad.length === 0 && badFitFailures === 0 && site.stats.ordersDone >= 9 && site.stats.ordersStarted >= 9,
    { tick9, built: built.map((b) => ({ x: b.x, z: b.z, top: +b.top.toFixed(3) })), fnds: fnds.length, tops, expectedTops, adjBad, badFitFailures, stats: { o: site.stats.ordersStarted, d: site.stats.ordersDone, f: site.stats.ordersFailed } });
  check('per-foundation top representation is real in world records: each built foundation top equals baseY + level*1.5, its bottom is its own terrain-following skirt, and the ledger marks all 9 foundations installed', fnds.every((f) => { const k = Object.values(fit.tops).find((v) => Math.abs(v - f.d.top) < 1e-6); return k !== undefined; }) &&
    fnds.every((f) => f.d.bottom < f.d.top - 0.9) && installedParts.filter((p) => p.role === 'foundation').length === fparts.length,
    { installed: installedParts.map((p) => p.type), wallsAt9, slots: Object.values(site.ledger.slots).map((s) => s.state) });
  check('foundation phase consumed real Wood (bootstrap + build): the bot gathered/crafted through normal work orders, so the stepped build is not a shortcut/materialize call', woodStart === 0 && (site.stats.gathers > 0 || site.stats.crafts > 0) && (woodEnd !== woodStart || built.length === fparts.length), { woodStart, woodEnd, gathers: site.stats.gathers, crafts: site.stats.crafts });

  const failed = checks.filter((x) => !x).length;
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length + ' (stepped foundation-phase E2E; full-site completion remains a documented limitation)');
  process.exit(failed ? 1 : 0);
})();
