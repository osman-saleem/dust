'use strict';
// Slice B retrofit focused probe (BASE_GAME_PREREQUISITES_HANDOFF.md Â§7):
//  - bot ActionRuntime tool tiers: rock 50% / stone 75% / metal 100% totals,
//    per-hit integer schedules, swing intervals, tree/log/node eligibility;
//  - Tool Cupboard gate for bot build/place actions, self-authorization action
//    (owner never auto-authorized), Tool Cupboard foundation-only placement +
//    authorized:[] start, Sleeping Bag on foundation and on bare ground.
// The construction bootstrap / full package / legacy restore coverage lives in
// dbg/construction_b_unit.js and dbg/base_blueprints_unit.js.
// Run from repository root: node dbg/sliceb_retrofit_unit.js
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const rules = require('../shared/game-rules');
const blueprints = require('../server/base-blueprints');

const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 2400); } catch (e) { return String(detail); } })()));
}
const clone = (v) => JSON.parse(JSON.stringify(v));
const FLAT = 5, flat = () => FLAT;
const rooms = [];
function mk(name) {
  const r = new Room(name); clearInterval(r.timer); rooms.push(r);
  r._msgs = [];
  const orig = r.broadcast.bind(r);
  r.broadcast = (m) => { r._msgs.push(m); return orig(m); };
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  r.enableWorldView({ heightAt: flat, resources: [], trees: [], hemp: [] });
  return r;
}
function advance(r, ms) { let left = Math.max(0, ms) / 1000; while (left > 1e-9) { const sec = Math.min(left, 0.05); r.agents.actions.tick(sec); left -= sec; } }
function finishCooldown(r, botId) { const wait = r.agents.actions.cooldowns.get(botId) - r.agents.actions.nowMs; if (wait > 0) advance(r, Math.ceil(wait)); }
const inv = (rec) => rec.inventory.filter(Boolean).map((s) => s.id + ':' + s.count).sort().join(',');
const cnt = (rec, id) => rec.inventory.filter((s) => s && s.id === id).reduce((n, s) => n + s.count, 0);

try {
  // ---------------- 1. tool tiers through the authoritative action layer ------
  {
    const r = mk('sliceb_tools');
    r.spawnBot({ id: 'toolbot', name: 'Tool Bot', teamId: 'blue', position: [0, 10, 0], yaw: 0,
      loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }, { id: 'stone_axe', count: 1 }, { id: 'stone_pickaxe', count: 1 }, { id: 'axe', count: 1 }, { id: 'pickaxe', count: 1 }] } });
    const rec = r.agents.get('toolbot'), acts = r.agents.actions;
    const act = (type, params) => r.botAct('toolbot', type, params);
    const last = () => r.botAction('toolbot');
    const setTree = (i) => r.world.trees.set(i, { health: rules.TREE_HITS, state: 'alive', x: 0, y: 10, z: -2 });
    const point = [0, 10.5, -2];
    r.botAimAt('toolbot', point);
    const equip = (tool) => { act('equip', { tool }); advance(r, 250); };
    const g = (params) => { finishCooldown(r, 'toolbot'); return act('gather', params); };
    const hitTree = (idx, holdMs = 600) => { const res = g({ kind: 'tree', index: idx, point }); if (!res.ok) return res; advance(r, holdMs); return res; };

    // rock: slower (1.4 s), 25 per hit, 500 total over 20 hits (50% of axe 1000)
    equip('rock');
    setTree(1);
    let res = g({ kind: 'tree', index: 1, point });
    const rockCd = acts.cooldowns.get('toolbot') - acts.nowMs;
    advance(r, 250);
    const rockFirst = cnt(rec, 'wood');
    advance(r, 300);
    for (let k = 1; k < 20; k++) { finishCooldown(r, 'toolbot'); hitTree(1); advance(r, 100); }
    check('rock tree: 1.4 s swing; first hit 25 wood; a full 20-hit depletion pays exactly 500 wood (50% of the 1000 axe baseline) and the tree falls',
      res.ok && rockCd === 1400 && rockFirst === 25 && cnt(rec, 'wood') === 500 && r.world.trees.get(1).health === 0 && r.world.trees.get(1).state === 'falling',
      { rockCd, rockFirst, wood: cnt(rec, 'wood'), tree: r.world.trees.get(1) });

    // stone_axe on a fresh tree: 0.8 s, first hit 37, 750 total (75%)
    equip('stone_axe'); setTree(2);
    const w0 = cnt(rec, 'wood');
    res = g({ kind: 'tree', index: 2, point });
    const stoneCd = acts.cooldowns.get('toolbot') - acts.nowMs;
    advance(r, 200);
    const stoneFirst = cnt(rec, 'wood') - w0;
    advance(r, 250);
    for (let k = 1; k < 20; k++) { finishCooldown(r, 'toolbot'); hitTree(2); advance(r, 100); }
    check('stone axe tree: 0.8 s swing; first hit 37 wood; a full 20-hit depletion pays exactly 750 wood (75%); independent of the rock run',
      res.ok && stoneCd === 800 && stoneFirst === 37 && cnt(rec, 'wood') - w0 === 750 && r.world.trees.get(2).state === 'falling',
      { stoneCd, stoneFirst, gained: cnt(rec, 'wood') - w0, tree: r.world.trees.get(2) });

    // axe baseline unchanged: 1.0 s, first hit 50
    equip('axe'); setTree(3);
    const w1 = cnt(rec, 'wood');
    res = g({ kind: 'tree', index: 3, point });
    const axeCd = acts.cooldowns.get('toolbot') - acts.nowMs;
    advance(r, 300);
    check('metal axe baseline unchanged: 1.0 s swing, first hit 50 wood', res.ok && axeCd === 1000 && cnt(rec, 'wood') - w1 === 50, { axeCd, gained: cnt(rec, 'wood') - w1 });
    advance(r, 300);

    // nodes: pickaxe 1000 / stone_pickaxe 750 / rock 500 over 14 hits; intervals 1.5 / 1.2 / 2.1
    const nodeId = 'stone-91001';
    const setNode = () => r.world.resources.set(nodeId, { type: 'stone', health: rules.RESOURCE_NODE_HITS, hitsTaken: 0, alive: true, x: 0, y: 10, z: -2 });
    const hitNode = (holdMs = 600) => { const out = g({ kind: 'resource', id: nodeId, nodeType: 'stone', point }); if (out.ok) advance(r, holdMs); return out; };
    const runNode = (tool) => {
      equip(tool); setNode();
      const s0 = cnt(rec, 'stone');
      let out = g({ kind: 'resource', id: nodeId, nodeType: 'stone', point });
      const cd = acts.cooldowns.get('toolbot') - acts.nowMs;
      advance(r, 600); // rock windup 0.2208 s; stone 0.2576 s; metal 0.345 s
      const first = cnt(rec, 'stone') - s0;
      for (let k = 1; k < rules.RESOURCE_NODE_HITS; k++) { finishCooldown(r, 'toolbot'); hitNode(); advance(r, 100); }
      return { cd, first, gained: cnt(rec, 'stone') - s0, node: clone(r.world.resources.get(nodeId)), ok: out.ok };
    };
    const nPick = runNode('pickaxe'), nStone = runNode('stone_pickaxe'), nRock = runNode('rock');
    check('node yields per tool: pickaxe 1000 stone (first hit 71, 1.5 s), stone_pickaxe 750 (first 53, 1.2 s), rock 500 (first 35, 2.1 s); each 14 hits depletes the node exactly',
      nPick.ok && nPick.cd === 1500 && nPick.first === 71 && nPick.gained === 1000 && nPick.node.alive === false && nPick.node.hitsTaken === 14 &&
      nStone.ok && nStone.cd === 1200 && nStone.first === 53 && nStone.gained === 750 && nStone.node.hitsTaken === 14 &&
      nRock.ok && nRock.cd === 2100 && nRock.first === 35 && nRock.gained === 500 && nRock.node.hitsTaken === 14,
      { nPick, nStone, nRock });

    // wrong tool for a target class is refused before any swing/cooldown
    equip('stone_axe'); setNode();
    const wrong = g({ kind: 'resource', id: nodeId, nodeType: 'stone', point });
    setTree(4); equip('stone_pickaxe');
    const wrong2 = g({ kind: 'tree', index: 4, point });
    setTree(4); equip('pickaxe');
    const wrong3 = g({ kind: 'tree', index: 4, point });
    check('tool eligibility is enforced: stone_axe cannot mine a node, stone_pickaxe and pickaxe cannot chop a tree (wrong_tool before any swing/cooldown)',
      wrong.ok === false && wrong.reason === 'wrong_tool' && wrong.detail.eligible.includes('rock') &&
      wrong2.ok === false && wrong2.reason === 'wrong_tool' && wrong2.detail.eligible.includes('rock') &&
      wrong3.ok === false && wrong3.reason === 'wrong_tool' && r.world.resources.get(nodeId).hitsTaken === 0 && (r.world.trees.get(4).health === rules.TREE_HITS || r.world.trees.get(4).health === undefined),
      { wrong, wrong2, wrong3 });

    // logs: axe 10 -> 10, stone_axe 10 -> 7 (per-hit 0/1 pattern), rock 10 -> 5 (alternating 0,1)
    const setLog = (i) => r.world.logs.set(i, { health: rules.LOG_HITS, alive: true, gone: false, x: 0, y: 10, z: -2 });
    const runLog = (tool, i) => {
      equip(tool); setLog(i);
      const s0 = cnt(rec, 'wood'); const gains = [];
      for (let k = 0; k < rules.LOG_HITS; k++) {
        if (k) finishCooldown(r, 'toolbot');
        const out = g({ kind: 'log', index: i, point });
        if (!out.ok) return { ok: false, why: out.reason, gains };
        advance(r, 600);
        gains.push(cnt(rec, 'wood') - s0 - gains.reduce((a, b) => a + b, 0));
      }
      return { ok: true, gains, gained: cnt(rec, 'wood') - s0, log: clone(r.world.logs.get(i)) };
    };
    const lAxe = runLog('axe', 1), lStone = runLog('stone_axe', 2), lRock = runLog('rock', 3);
    check('log yields: axe 10 wood over 10 hits, stone_axe exactly 7 (integer schedule), rock exactly 5 (alternating 0/1, never rounds half a log up); the log is consumed at 0 health',
      lAxe.ok && lAxe.gained === 10 && lStone.ok && lStone.gained === 7 && lStone.gains.join(',') === '0,1,1,0,1,1,0,1,1,1' &&
      lRock.ok && lRock.gained === 5 && lRock.gains.join(',') === '0,1,0,1,0,1,0,1,0,1' && lAxe.log.alive === false && lStone.log.alive === false && lRock.log.alive === false,
      { lAxe, lStone, lRock });
  }

  // ---------------- 2. Tool Cupboard gate + self-authorization + placements ---
  {
    const r = mk('sliceb_gate');
    r.spawnBot({ id: 'gatebot', name: 'Gate Bot', teamId: 'blue', position: [2, 5.3, 4.2], yaw: 0,
      loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }, { id: 'torch', count: 1 }, { id: 'sleeping_bag', count: 2 }, { id: 'tool_cupboard', count: 1 }] } });
    const rec = r.agents.get('gatebot');
    const act = (type, params) => r.botAct('gatebot', type, params);
    const last = () => r.botAction('gatebot');
    const poly = [[0.5, 1], [3.5, 1], [3.5, 4], [0.5, 4]];
    r.world.builds.set('gatebot:b1', { uid: 'gatebot:b1', owner: 'gatebot', nid: 1, type: 'foundation_sq', tier: 'wood',
      d: { type: 'foundation_sq', x: 2, z: 2.5, cx: 2, cz: 2.5, yaw: 0, top: 5.3, bottom: 4.7, minY: 4.7, maxY: 5.3, poly } });
    // A covering Tool Cupboard owned by SOMEONE ELSE, nobody authorized:
    r.world.deployables.set('other:e1', { uid: 'other:e1', owner: 'other', nid: 1, type: 'tool_cupboard', data: { x: 0, z: 2.5, base: 5.3, yaw: 0, supportType: 'foundation_sq' }, authorized: [] });
    r._msgs.length = 0;
    const gate0 = r._cupboardGate('gatebot', 1.3, 2.5);
    r.botAimAt('gatebot', [1.3, 5.8, 2.5]);
    const denied = act('place', { type: 'sleeping_bag', hostUid: 'gatebot:b1', x: 1.3, z: 2.5, yaw: 0 });
    check('bot place action inside an unauthorized Tool Cupboard radius is refused with cupboard_unauthorized before any charge/record/broadcast (owner never auto-authorized)',
      gate0 === 'cupboard_unauthorized' && denied.ok === false && denied.reason === 'cupboard_unauthorized' && cnt(rec, 'sleeping_bag') === 2 && !r._msgs.some((m) => m.t === 'deploy:add') && !last(), { gate0, denied, inv: inv(rec) });
    // Self-authorize at the cupboard via the authoritative action (E-equivalent).
    r.botAimAt('gatebot', [0, 6.3, 2.5]);
    const authAct = act('cupboard_authorize', { uid: 'other:e1' });
    advance(r, 300);
    const authRec = r.world.deployables.get('other:e1');
    const authMsg = r._msgs.filter((m) => m.t === 'cupboard:set').pop();
    check('cupboard_authorize (bot E-equivalent) adds the bot stable id to the covering cupboard list, broadcasts cupboard:set {uid, authorized, by: botId}, and opens the gate; repeating it is idempotent',
      authAct.ok && last().status === 'done' && authRec.authorized.includes('gatebot') && authRec.authorized.length === 1 && authMsg && authMsg.uid === 'other:e1' && authMsg.by === 'gatebot' && authMsg.authorized.includes('gatebot') && r._cupboardGate('gatebot', 1.3, 2.5) === null,
      { authAct, action: last(), authorized: authRec.authorized, authMsg });
    r.botAimAt('gatebot', [0, 6.3, 2.5]);
    const auth2 = act('cupboard_authorize', { uid: 'other:e1' }); advance(r, 300);
    check('cupboard_authorize is idempotent: second action reports already:true and leaves exactly one id in the list',
      auth2.ok && last().status === 'done' && last().result && last().result.already === true && authRec.authorized.length === 1 && authRec.authorized[0] === 'gatebot', { action: last(), authorized: authRec.authorized });
    // Now the bag placement is allowed by the gate and lands as a real record.
    r.botAimAt('gatebot', [1.3, 5.8, 2.5]);
    const placed = act('place', { type: 'sleeping_bag', hostUid: 'gatebot:b1', x: 1.3, z: 2.5, yaw: 0 });
    advance(r, 500);
    const bag = [...r.world.deployables.values()].find((d) => d.type === 'sleeping_bag');
    check('after self-authorization the authorized bot places the Sleeping Bag on the foundation: real owned record with server-owned name/cooldown and support fields; item consumed; deploy:add broadcast',
      placed.ok && last().status === 'done' && bag && bag.owner === 'gatebot' && bag.data.name === 'Sleeping Bag' && bag.data.cooldownUntil === 0 && bag.data.base === 5.3 && bag.data.hostNid === 1 && bag.data.supportType === 'foundation_sq' && cnt(rec, 'sleeping_bag') === 1 && r._msgs.some((m) => m.t === 'deploy:add' && m.type === 'sleeping_bag' && m.uid === bag.uid),
      { placed, action: last(), bag: bag && { uid: bag.uid, owner: bag.owner, data: bag.data }, inv: inv(rec) });
  }

  // ---------------- 3. Tool Cupboard placement rules + owner not auto-authorized + ground bag ----
  {
    const r = mk('sliceb_place');
    r.spawnBot({ id: 'placebot', name: 'Place Bot', teamId: 'blue', position: [10, FLAT, 11.6], yaw: 0,
      loadout: { tool: 'rock', items: [{ id: 'rock', count: 1 }, { id: 'torch', count: 1 }, { id: 'sleeping_bag', count: 3 }, { id: 'tool_cupboard', count: 1 }] } });
    const rec = r.agents.get('placebot');
    const act = (type, params) => r.botAct('placebot', type, params);
    const last = () => r.botAction('placebot');
    const poly = [[0.5, 1], [3.5, 1], [3.5, 4], [0.5, 4]];
    r.world.builds.set('placebot:b1', { uid: 'placebot:b1', owner: 'placebot', nid: 1, type: 'foundation_sq', tier: 'wood',
      d: { type: 'foundation_sq', x: 2, z: 2.5, cx: 2, cz: 2.5, yaw: 0, top: 5.3, bottom: 4.7, minY: 4.7, maxY: 5.3, poly } });
    r._msgs.length = 0;
    // Sleeping bag on bare ground first (allowed by the placement rules).
    r.botAimAt('placebot', [10, 5.5, 10]);
    const groundBag = act('place', { type: 'sleeping_bag', x: 10, z: 10, yaw: 0 });
    advance(r, 500);
    const gbag = [...r.world.deployables.values()].find((d) => d.type === 'sleeping_bag' && d.data.x === 10 && d.data.z === 10);
    check('a Sleeping Bag can be placed on bare ground (no host build): base = shared terrain height, supportType ground, hostNid null; a Tool Cupboard cannot be placed on bare ground',
      groundBag.ok && last().status === 'done' && gbag && gbag.owner === 'placebot' && gbag.data.base === FLAT && gbag.data.supportType === 'ground' && gbag.data.hostNid === null && cnt(rec, 'sleeping_bag') === 2,
      { groundBag, action: last(), gbag: gbag && gbag.data, inv: inv(rec) });
    // Move the bot next to the foundation; place the Tool Cupboard on it.
    Object.assign(rec.player, { x: 2, y: 5.3, z: 4.6, onGround: true });
    r.botAimAt('placebot', [2.8, 5.8, 2.5]);
    const nohost = act('place', { type: 'tool_cupboard', x: 2.8, z: 2.5, yaw: 0 });
    const cupPlace = act('place', { type: 'tool_cupboard', hostUid: 'placebot:b1', x: 2.8, z: 2.5, yaw: 0 });
    advance(r, 500);
    const cup = [...r.world.deployables.values()].find((d) => d.type === 'tool_cupboard');
    const depAdd = r._msgs.filter((m) => m.t === 'deploy:add' && m.type === 'tool_cupboard').pop();
    check('Tool Cupboard placement requires a foundation/floor host (bare ground refused): valid spot on the foundation creates the owned record with authorized: [], deploy:add authorized: []; the OWNER is still unauthorized at their own cupboard',
      nohost.ok === false && cupPlace.ok && last().status === 'done' && cup && cup.owner === 'placebot' && Array.isArray(cup.authorized) && cup.authorized.length === 0 && depAdd && Array.isArray(depAdd.authorized) && depAdd.authorized.length === 0 &&
      r._cupboardGate('placebot', 2.8, 2.5) === 'cupboard_unauthorized' && cnt(rec, 'tool_cupboard') === 0,
      { nohost, cupPlace, action: last(), cup: cup && { uid: cup.uid, owner: cup.owner, authorized: cup.authorized }, depAdd: depAdd && depAdd.authorized, inv: inv(rec) });
    // A second placement inside the (now covering) cupboard is refused until self-auth.
    r.botAimAt('placebot', [1.3, 5.8, 2.5]);
    const bagDenied = act('place', { type: 'sleeping_bag', hostUid: 'placebot:b1', x: 1.3, z: 2.5, yaw: 0 });
    r.botAimAt('placebot', [2.8, 6.3, 2.5]);
    const selfAuth = act('cupboard_authorize', { uid: cup.uid }); advance(r, 300);
    r.botAimAt('placebot', [1.3, 5.8, 2.5]);
    const bagOk = act('place', { type: 'sleeping_bag', hostUid: 'placebot:b1', x: 1.3, z: 2.5, yaw: 0 }); advance(r, 500);
    const bag2 = [...r.world.deployables.values()].find((d) => d.type === 'sleeping_bag' && d.data.hostNid === 1);
    check('after installing its own Tool Cupboard the owner must still self-authorize: bag placement inside the radius is refused (cupboard_unauthorized), then succeeds after cupboard_authorize; the authorization list persists in exportState',
      bagDenied.ok === false && bagDenied.reason === 'cupboard_unauthorized' && selfAuth.ok && last().status === 'done' && cup.authorized.includes('placebot') && bagOk.ok && bag2 && bag2.owner === 'placebot' && bag2.data.hostNid === 1 && r._cupboardGate('placebot', 1.3, 2.5) === null &&
      (() => { const ex = r.exportState(); const c2 = ex.deployables.find((d) => d.type === 'tool_cupboard'); return c2 && Array.isArray(c2.authorized) && c2.authorized.includes('placebot'); })(),
      { bagDenied, selfAuth, action: last(), authorized: cup.authorized, bag2: bag2 && bag2.data, inv: inv(rec) });
  }
} catch (e) {
  check('probe completed without unexpected exception', false, e && e.stack || String(e));
} finally {
  for (const r of rooms) clearInterval(r.timer);
}
const failed = checks.filter((c) => !c).length;
console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
process.exit(failed ? 1 : 0);
