'use strict';
// Regression probe for the "bot hits a non-existent tree and gets wood" bug.
//
// Invariant under test: the room's authoritative world record is the ONLY
// source of an entity's existence, position, health and depletion. A world-view
// catalog row without a record is not a target; a record relocated by the
// client-respawn system is followed at its NEW position; and a harvest action
// can never fabricate a full-health entity from a missing map entry or pay out
// against a stale requested point.
//
// Run from repository root: node dbg/gather_world_truth_unit.js
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const rules = require('../shared/game-rules');
const config = require('../server/config');

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2600); } catch (e) { return String(e); } })()));
}
const FLAT = 5, flat = () => FLAT;
const ID = 'bot-truth';
const rooms = [];
function mk(name, opts = {}) {
  const r = new Room(name); clearInterval(r.timer); rooms.push(r);
  r.broadcast = () => {};
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  r.enableWorldView({ heightAt: flat, resources: opts.resources || [], trees: opts.trees || [], hemp: opts.hemp || [] });
  return r;
}
function advance(r, ms) {
  let left = Math.max(0, ms) / 1000;
  while (left > 1e-9) { const sec = Math.min(left, 0.05); r.agents.actions.tick(sec); left -= sec; }
}
function finishCooldown(r, id) {
  const wait = r.agents.actions.cooldowns.get(id) - r.agents.actions.nowMs;
  if (wait > 0) advance(r, Math.ceil(wait));
}
function count(rec, item) {
  return rec.inventory.filter((s) => s && s.id === item).reduce((n, s) => n + s.count, 0);
}
function bot(r, tool, items) {
  const spawned = r.spawnBot({ id: ID, name: 'Truth Bot', teamId: 'blue', position: [0, FLAT, 0], yaw: 0,
    loadout: { tool, items: items || [{ id: tool, count: 1 }] } });
  if (!spawned) throw new Error('fixture bot failed to spawn');
  const rec = r.agents.get(ID);
  advance(r, 300);
  r.botAct(ID, 'equip', { tool });
  advance(r, 300);
  finishCooldown(r, ID);
  return rec;
}
function aim(r, point) { r.botAimAt(ID, point); }
const client = (id) => ({ id: id || 'client-respawn' });

(async () => {
  try {
    // ---------------- 1. scene admission is one-time and never resets world truth -------
    {
      const r = mk('gt_admit', {
        trees: [{ index: 7, x: 0, y: FLAT, z: -2, radius: 0.8, species: 1 }],
        resources: [{ id: 'stone-500', type: 'stone', x: 0, y: FLAT, z: -2, radius: 0.66, scale: 1 }],
        hemp: [{ id: 'hemp-1', x: 0, y: FLAT, z: -2, radius: 0.5, scale: 1, yaw: 0 }],
      });
      const t = r.world.trees.get(7), n = r.world.resources.get('stone-500'), h = r.world.hemp.get('hemp-1');
      check('a reported live scenery row is admitted once to room.world: tree/node records exist at the reported position with full health, hemp is alive',
        !!t && t.state === 'alive' && t.health === config.CHOP_HITS && t.x === 0 && t.z === -2 &&
        !!n && n.alive === true && n.health === rules.RESOURCE_NODE_HITS && n.x === 0 && n.z === -2 &&
        !!h && h.alive === true && h.x === 0 && h.z === -2,
        { t, n, h });
      // Damage / deplete the real records, then report the same live rows again.
      t.health = 11; n.health = 9; n.hitsTaken = 5; h.alive = false;
      r.worldView.addTree({ index: 7, x: 0, y: FLAT, z: -2, radius: 0.8, species: 1 });
      r.worldView.addResource({ id: 'stone-500', type: 'stone', x: 0, y: FLAT, z: -2, radius: 0.66, scale: 1 });
      r.worldView.addHemp({ id: 'hemp-1', x: 0, y: FLAT, z: -2, radius: 0.5, scale: 1, yaw: 0 });
      const ts = r.worldView.treeState(7), ns = r.worldView.resourceState('stone-500'), hs = r.worldView.hempState('hemp-1');
      check('re-reporting a known live row never resets or resurrects authoritative state: tree health 11, node health 9, picked hemp stays dead, and the view reports exactly that',
        t.health === 11 && ts.health === 11 && ts.alive && n.health === 9 && n.hitsTaken === 5 && ns.health === 9 && ns.hitsTaken === 5 && hs.alive === false && r.world.hemp.get('hemp-1').alive === false,
        { ts, ns, hs });
      // A legacy live record created before positions were stored is backfilled
      // from the report without touching its health/state.
      r.world.trees.set(77, { health: 13, state: 'alive' });
      r.worldView.addTree({ index: 77, x: 4, y: FLAT, z: 1, radius: 0.9, species: 0 });
      const l = r.world.trees.get(77), ls = r.worldView.treeState(77);
      check('a legacy live tree record with no stored position is backfilled from the reported row (health 13 unchanged); the view becomes position-authoritative',
        l.health === 13 && l.state === 'alive' && l.x === 4 && l.z === 1 && ls.alive && ls.x === 4 && ls.z === 1 && ls.health === 13, { l, ls });
    }

    // ---------------- 2. client-respawn relocation of a tree: bot cannot hit the old spot ------
    {
      const r = mk('gt_tree_relocate', { trees: [{ index: 7, x: 0, y: FLAT, z: -2, radius: 0.8, species: 1 }] });
      const rec = bot(r, 'stone_axe');
      const oldPoint = [0, FLAT + 0.5, -2], newPoint = [6, FLAT + 0.5, 3];
      // Real lifecycle: tree 7 was felled, then the client-respawn system places
      // the SAME authoritative slot somewhere else (the client catalog is stale).
      r.world.trees.set(7, { ...r.world.trees.get(7), health: 0, state: 'falling', diedAt: Date.now() });
      r.handleOp(client(), { op: 'tree:respawn', i: 7, x: 6, y: FLAT, z: 3, scale: 1, yaw: 0 });
      const moved = r.world.trees.get(7), ts = r.worldView.treeState(7);
      check('tree:respawn relocates the authoritative record; WorldView reports the NEW position/health despite the old catalog row',
        moved.state === 'alive' && moved.health === config.CHOP_HITS && moved.x === 6 && moved.z === 3 && r.worldView.treeCatalog.get(7).x === 0 &&
        ts.alive && ts.x === 6 && ts.z === 3 && ts.health === config.CHOP_HITS, { moved, ts, catalog: r.worldView.treeCatalog.get(7) });

      aim(r, oldPoint);
      const woodBefore = count(rec, 'wood');
      const stale = r.botAct(ID, 'gather', { kind: 'tree', index: 7, point: oldPoint });
      advance(r, 1200);
      const afterStale = r.world.trees.get(7);
      check('a bot standing at the stale old spot is refused with out_of_range: no wood, no damage to the real (relocated) tree, no cooldown, no fabricated target',
        stale.ok === false && stale.reason === 'out_of_range' && count(rec, 'wood') === woodBefore && afterStale.health === config.CHOP_HITS && afterStale.state === 'alive' &&
        afterStale.x === 6 && afterStale.z === 3 && !r.agents.actions.isBusy(ID), { stale, afterStale, wood: count(rec, 'wood') });

      // The bot follows the record to its new position and the real hit lands.
      rec.player.x = 6; rec.player.z = 0;
      aim(r, newPoint);
      const fresh = r.botAct(ID, 'gather', { kind: 'tree', index: 7, point: newPoint });
      advance(r, 1000);
      const done = r.botAction(ID);
      check('at the relocated tree the same stone axe hits for real: accepted, +37 wood (first stone-axe hit), tree health 19; the payout came from the authoritative position',
        fresh.ok === true && count(rec, 'wood') === 37 && r.world.trees.get(7).health === config.CHOP_HITS - 1 && done.status === 'done' && done.result && done.result.gained && done.result.gained.wood === 37,
        { fresh, wood: count(rec, 'wood'), tree: r.world.trees.get(7), done });
    }

    // ---------------- 3. client-respawn relocation of an ore node ----------------------------
    {
      const r = mk('gt_node_relocate', { resources: [{ id: 'stone-500', type: 'stone', x: 0, y: FLAT, z: -2, radius: 0.66, scale: 1 }] });
      const rec = bot(r, 'stone_pickaxe');
      const oldPoint = [0, FLAT + 0.5, -2], newPoint = [6, FLAT + 0.5, 3];
      r.world.resources.set('stone-500', { ...r.world.resources.get('stone-500'), alive: false, health: 0, hitsTaken: rules.RESOURCE_NODE_HITS });
      r.handleOp(client(), { op: 'resource:respawn', id: 'stone-500', type: 'stone', x: 6, y: FLAT, z: 3, scale: 1 });
      const ns = r.worldView.resourceState('stone-500');
      check('resource:respawn relocates the node record; WorldView reports the new position and full health while the catalog row is still the old spot',
        ns && ns.alive && ns.x === 6 && ns.z === 3 && ns.health === rules.RESOURCE_NODE_HITS && r.worldView.resourceCatalog.get('stone-500').x === 0, { ns, catalog: r.worldView.resourceCatalog.get('stone-500') });
      aim(r, oldPoint);
      const stale = r.botAct(ID, 'gather', { kind: 'resource', id: 'stone-500', nodeType: 'stone', point: oldPoint });
      advance(r, 1400);
      const nodeAfter = r.world.resources.get('stone-500');
      check('a bot at the stale node spot is refused with out_of_range and gains no stone; the real relocated node is untouched',
        stale.ok === false && stale.reason === 'out_of_range' && count(rec, 'stone') === 0 && nodeAfter.health === rules.RESOURCE_NODE_HITS && nodeAfter.hitsTaken === 0 && nodeAfter.x === 6 && nodeAfter.z === 3,
        { stale, nodeAfter, stone: count(rec, 'stone') });
      rec.player.x = 6; rec.player.z = 0;
      aim(r, newPoint);
      const fresh = r.botAct(ID, 'gather', { kind: 'resource', id: 'stone-500', nodeType: 'stone', point: newPoint });
      advance(r, 1300);
      check('at the relocated node the stone pickaxe hits for real: accepted, +53 stone (first stone-pickaxe hit), hitsTaken 1',
        fresh.ok === true && count(rec, 'stone') === 53 && r.world.resources.get('stone-500').hitsTaken === 1 && r.botAction(ID).status === 'done', { fresh, stone: count(rec, 'stone'), node: r.world.resources.get('stone-500') });
    }

    // ---------------- 4. client-respawn relocation of hemp ------------------------------------
    {
      const r = mk('gt_hemp_relocate', { hemp: [{ id: 'hemp-1', x: 0, y: FLAT, z: -2, radius: 0.5, scale: 1, yaw: 0 }] });
      const rec = bot(r, 'stone_axe');
      const oldPoint = [0, FLAT + 0.5, -2], newPoint = [6, FLAT + 0.5, 3];
      r.world.hemp.set('hemp-1', { ...r.world.hemp.get('hemp-1'), alive: false });
      r.handleOp(client(), { op: 'hemp:respawn', id: 'hemp-1', x: 6, y: FLAT, z: 3, scale: 1, yaw: 0 });
      const hs = r.worldView.hempState('hemp-1');
      aim(r, oldPoint);
      const stale = r.botAct(ID, 'pick_hemp', { id: 'hemp-1', point: oldPoint });
      advance(r, 600);
      check('hemp:respawn relocation is reflected by WorldView; picking at the stale spot is out_of_range with no cloth and the bush stays alive',
        hs && hs.alive && hs.x === 6 && hs.z === 3 && stale.ok === false && stale.reason === 'out_of_range' && count(rec, 'cloth') === 0 && r.world.hemp.get('hemp-1').alive === true,
        { hs, stale, hemp: r.world.hemp.get('hemp-1') });
      rec.player.x = 6; rec.player.z = 0;
      aim(r, newPoint);
      const fresh = r.botAct(ID, 'pick_hemp', { id: 'hemp-1', point: newPoint });
      advance(r, 600);
      check('at the relocated hemp the pick succeeds through the authoritative anchor: +10 cloth and the real plant is consumed',
        fresh.ok === true && count(rec, 'cloth') === rules.HEMP_REWARD.count && r.world.hemp.get('hemp-1').alive === false && r.botAction(ID).status === 'done',
        { fresh, cloth: count(rec, 'cloth'), hemp: r.world.hemp.get('hemp-1') });
    }

    // ---------------- 5. catalog identity without an authoritative record is NOT a target --------
    {
      const r = mk('gt_missing_record', {
        trees: [{ index: 9, x: 0, y: FLAT, z: -2, radius: 0.8, species: 1 }],
        resources: [{ id: 'stone-501', type: 'stone', x: 0, y: FLAT, z: -2, radius: 0.66, scale: 1 }],
      });
      const rec = bot(r, 'stone_axe', [{ id: 'stone_axe', count: 1 }, { id: 'stone_pickaxe', count: 1 }]);
      // Simulate a stale view row whose world record does not exist (the old
      // lazy-creation path would have invented a full target on impact).
      r.world.trees.delete(9); r.world.resources.delete('stone-501');
      check('a catalog row with no room.world record has no state: treeState/resourceState return null (not a fresh full-health entity)',
        r.worldView.treeState(9) === null && r.worldView.resourceState('stone-501') === null &&
        !r.worldView.snapshot(ID).trees.some((t) => t.index === 9) && !r.worldView.snapshot(ID).resources.some((x) => x.id === 'stone-501'),
        { tree: r.worldView.treeState(9), resource: r.worldView.resourceState('stone-501') });
      aim(r, [0, FLAT + 0.5, -2]);
      const ghostTree = r.botAct(ID, 'gather', { kind: 'tree', index: 9, point: [0, FLAT + 0.5, -2] });
      r.botAct(ID, 'equip', { tool: 'stone_pickaxe' });
      advance(r, 300);
      const ghostNode = r.botAct(ID, 'gather', { kind: 'resource', id: 'stone-501', nodeType: 'stone', point: [0, FLAT + 0.5, -2] });
      advance(r, 900);
      check('gathering a catalog-only ghost is refused at precondition time with target_gone for both tree and node; nothing is gained and no world record is fabricated',
        ghostTree.ok === false && ghostTree.reason === 'target_gone' && ghostNode.ok === false && ghostNode.reason === 'target_gone' &&
        count(rec, 'wood') === 0 && count(rec, 'stone') === 0 && !r.world.trees.has(9) && !r.world.resources.has('stone-501') && !r.agents.actions.isBusy(ID),
        { ghostTree, ghostNode, wood: count(rec, 'wood'), stone: count(rec, 'stone'), trees: [...r.world.trees.keys()], resources: [...r.world.resources.keys()] });
    }

    // ---------------- 6. a missing world record is still refused mid-action (impact guard) ----
    {
      const r = mk('gt_impact_guard', { trees: [{ index: 11, x: 0, y: FLAT, z: -2, radius: 0.8, species: 1 }] });
      const rec = bot(r, 'stone_axe');
      aim(r, [0, FLAT + 0.5, -2]);
      const started = r.botAct(ID, 'gather', { kind: 'tree', index: 11, point: [0, FLAT + 0.5, -2] });
      // The record disappears during the wind-up (e.g. admin/world reset).
      r.world.trees.delete(11);
      advance(r, 1000);
      const act = r.botAction(ID);
      check('if the authoritative record vanishes mid-windup the impact fails with target_gone: no wood is paid and no record is recreated',
        started.ok === true && act.status === 'failed' && act.reason === 'target_gone' && count(rec, 'wood') === 0 && !r.world.trees.has(11),
        { started, act, wood: count(rec, 'wood') });
    }

    const failed = checks.filter((c) => !c.ok);
    console.log('\n' + (failed.length ? 'FAILED ' + failed.length : 'ALL PASS') + ' ' + (checks.length - failed.length) + '/' + checks.length);
    for (const r of rooms) { try { r.close && r.close(); } catch (e) { /* ignore */ } }
    process.exit(failed.length ? 1 : 0);
  } catch (e) {
    console.error('UNEXPECTED EXCEPTION', e && e.stack || e);
    for (const r of rooms) { try { r.close && r.close(); } catch (err) { /* ignore */ } }
    process.exit(1);
  }
})();
