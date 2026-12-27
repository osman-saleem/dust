'use strict';
// Regression probe for the 2026-12-27 stutter/CPU fixes:
//  - door open/close is an in-place NavWorld state change (no world rebuild,
//    same geometry revision, cached local-graph variants reused);
//  - identical client obstacle-catalog re-syncs are a cheap no-op (no revision
//    bump, no overlay rebuild, no walker replan trigger).
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const FLAT = 5, flat = () => FLAT;
let failures = 0;
function check(name, ok, detail) {
  if (!ok) failures++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || detail === undefined ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 1800); } catch (e) { return String(detail); } })()));
}
function mk(name) {
  const r = new Room(name); clearInterval(r.timer); r.broadcast = () => {};
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  return r;
}
const r = mk('nav_perf_door');
const door = { uid: 'base:door1', owner: 'alpha', nid: 1, type: 'door', data: { hostNid: 1, x: 4, z: 4, base: FLAT, yaw: 0, open: false, lock: { locked: true, code: '1234', authorized: ['bot-1'] } }, state: {}, updatedAt: Date.now() };
r.world.deployables.set(door.uid, door);
const w = r.getNavWorld();
const cluster = w.clusters[0];
const worldBuiltBefore = r.agents.events.filter((e) => e.type === 'nav:world_built').length;
const closedGraph = w._getGraph(cluster, 'bot-1', true, null);
const keyClosed = closedGraph && w._graphCache.get(cluster.id).size;
const rev0 = w.revision, doorRev0 = w.doorRevision || 0;
door.data.open = true;
const w2 = r.getNavWorld();
const openGraph = w2._getGraph(cluster, 'bot-1', true, null);
check('opening a door updates the same NavWorld in place: no rebuild, structure revision unchanged, doorRevision +1, world_built event count unchanged',
  w2 === w && w2.revision === rev0 && w2.doorRevision === doorRev0 + 1 && r.agents.events.filter((e) => e.type === 'nav:world_built').length === worldBuiltBefore && openGraph !== closedGraph && w2.doors[0].open === true,
  { same: w2 === w, rev: w2.revision, rev0, doorRevision: w2.doorRevision, doorRev0, graphs: [...w._graphCache.values()].reduce((n, m) => n + m.size, 0) });
door.data.open = false;
const w3 = r.getNavWorld();
const closedAgain = w3._getGraph(cluster, 'bot-1', true, null);
door.data.open = true;
const w4 = r.getNavWorld();
const openAgain = w4._getGraph(cluster, 'bot-1', true, null);
check('closed/open graph variants are cached across door swings (closing reuses closedGraph, reopening reuses openGraph) and each real state change bumps only doorRevision',
  w4 === w && closedAgain === closedGraph && openAgain === openGraph && w4.revision === rev0 && w4.doorRevision === doorRev0 + 3,
  { closedCached: closedAgain === closedGraph, openCached: openAgain === openGraph, doorRevision: w4.doorRevision });

// ---- identical obstacle catalog sync is a no-op -----------------------------
const r2 = mk('nav_perf_obstacles');
const c = { id: 'sync-probe' };
const msg = (seq, circles) => ({ v: 1, seq, parts: 1, part: 0, total: circles.length / 3, circles });
const ok1 = r2.receiveNavObstaclePart(c, msg(1, [1700, -1600, 26]));
const cat1 = r2.navObstacles, ov1 = r2.getTerrainObstacleOverlay();
const ok2 = r2.receiveNavObstaclePart(c, msg(2, [1700, -1600, 26])); // identical, periodic re-sync
const cat2 = r2.navObstacles, ov2 = r2.getTerrainObstacleOverlay();
check('identical periodic nav:obstacles re-sync is ignored: revision and overlay instance unchanged, no rebuild, nav:obstacles_unchanged recorded',
  ok1 === true && ok2 === true && cat1.revision === 1 && cat2 === cat1 && cat2.revision === 1 && ov2 === ov1 && r2.agents.events.some((e) => e.type === 'nav:obstacles_unchanged'),
  { ok1, ok2, rev: cat2.revision, sameOverlay: ov2 === ov1 });
const ok3 = r2.receiveNavObstaclePart(c, msg(3, [1800, -1600, 30])); // real change
const cat3 = r2.navObstacles, ov3 = r2.getTerrainObstacleOverlay();
check('a genuinely changed obstacle catalog still installs a new revision and rebuilds the overlay',
  ok3 === true && cat3 !== cat2 && cat3.revision === 2 && ov3 && ov3 !== ov2 && ov3.revision === 2,
  { ok3, rev: cat3 && cat3.revision, rebuilt: ov3 !== ov2 });

console.log(failures ? failures + ' FAILURES' : 'ALL PASS');
process.exit(failures ? 1 : 0);
