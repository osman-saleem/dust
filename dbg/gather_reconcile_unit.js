'use strict';
// Gather-claim reconciliation regression probe (revamp follow-up).
//
// Live two-team Tower trial exposed a stale-gather bug: a bravo bot ran
// "Gather 80 cloth (8 sites)" for 5m22s even after all four sleeping bags
// already existed (3 placed + 1 sitting in the site chest), and the last bag
// was assigned to that same bot, so the other three could not install it and
// the site stayed incomplete. Fix under test (server/agents/construction.js):
//   * `_reconcileGatherClaims(site)` runs inside the REAL ConstructionRuntime
//     tick for every active site (after `_monitor`): it re-plans
//     (`_plan(site).rawNeeds`) and cancels in-flight `gather` claims that are
//     over-sized or no longer needed (unless paused/interrupted or currently on
//     the deposit step). A cancelled claim decrements net `ordersStarted`,
//     increments `site.stats.ordersCancelled`, emits `order_cancelled` +
//     runtime `construction:order_cancelled`, frees the bot; carried items are
//     then delivered through Priority 2 and the freed bot re-dispatches.
//   * `_pickGatherBatch` caps: wood <= 2 trees (1 before the first foundation),
//     cloth <= 3 hemp plants, raw resource nodes <= 3.
//
// This probe drives the live Room.tick() loop through the REAL chat-command
// path (`/team_create` + `/teambuild`), never calls the private reconciler
// directly, and proves:
//   A. 4-crew shed (`/teambuild blue shed gather-probe`, real crew field kit):
//      - gathers really get cancelled in flight while over-sized or covered
//        (`ordersCancelled` + `construction:order_cancelled` runtime events,
//        claim was previously observed in `site.ledger.claims` and is gone);
//      - a freed bot either delivers what it already carried (Priority 2) or
//        re-dispatches a smaller batch, and no cancelled trip lingers;
//      - a control: ordinary still-needed gathers (yield within remaining need)
//        are NOT cancelled and complete normally (the reconciler does not nuke
//        every gather);
//      - batch caps hold for every started gather (cloth <= 3, wood <= 2,
//        nodes <= 3), so the "80 cloth (8 sites)" trip cannot be issued again;
//      - raw stock stays real: physical site chest == ledger.delivered and
//        crew inventories == ledger.carried at every cancellation sample and
//        at completion; the shed really completes 64/64 parts + 10/10 slots
//        with owned world build/deployable records and clean order stats.
//   B. 2-bot compact (`/teambuild blue compact bag-probe`), natural run:
//      the live loop itself reaches the live bug shape: bot-2, the ASSIGNED
//      placer of sleeping bag #2, is away on a start-of-trip 3-plant cloth
//      gather while raw cloth need drops to 0 because both sleeping bags are
//      already crafted and held by the crew (the other bot carries both, none
//      installed yet, bag #2 belongs to the away bot). The live reconciler
//      cancels that cloth gather, bot-2's next order on the SAME tick is the
//      Priority-2 deliver of the cloth it already foraged, it installs its own
//      sleeping bag with a real world deployable (tick 758), and the compact
//      bunk completes without a single additional hemp pick after the cancel.
//      (This is observed, not injected: no world state is written by the
//      probe in either scenario.)
//
// Run from repository root: node dbg/gather_reconcile_unit.js
// Diagnostic dump of every cancel: set GATHER_DEBUG=1.
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const commands = require('../server/commands');
const rules = require('../shared/game-rules');
const config = require('../server/config');
const terrain = require('../shared/terrain-height');

const FLAT = 5;
const flat = () => FLAT;
const TICK_MS = 100;
const DEBUG = !!process.env.GATHER_DEBUG;
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 6000); } catch (e) { return String(detail); } })()));
}
const clone = (v) => JSON.parse(JSON.stringify(v));
const sum = (o) => Object.values(o || {}).reduce((a, b) => a + (Number(b) || 0), 0);
function countsEqual(a, b, eps = 1e-6) {
  const A = a || {}, B = b || {};
  for (const k of new Set([...Object.keys(A), ...Object.keys(B)])) if (Math.abs((Number(A[k]) || 0) - (Number(B[k]) || 0)) > eps) return false;
  return true;
}
function pick(o, ids) { const out = {}; for (const id of ids) if (o && o[id]) out[id] = o[id]; return out; }

// Deterministic flat-terrain catalog (same flavour as dbg/construction_b_unit.js):
// 8 ore nodes ~26-34 m out, 36 trees in three rings (22 m inner, 30 m, 38 m),
// 20 wild hemp bushes ringed around (0, 22) ~22-38 m from the build target.
// Enough live wood/cloth for a 4-crew 64-piece shed with room for whole-tree
// batch surplus (the compact fixture's 16 trees were exactly consumed and
// stalled the shed on search_for_wood; that is fixture sizing, not the bug).
let fake = 0;
function catalog() {
  const resources = [];
  for (let i = 0; i < 8; i++) { const type = i % 2 === 0 ? 'stone' : 'metal'; resources.push({ id: type + '-' + (91000 + i), type, x: 26 + Math.floor(i / 2) * 4, y: FLAT, z: -10 + i * 3, radius: 0.66 }); }
  const trees = [];
  for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5; trees.push({ index: 100 + i, x: -22 * Math.cos(a), y: FLAT, z: 6 - 22 * Math.sin(a), radius: 0.8, species: i % 2 }); }
  for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3 + 0.3; trees.push({ index: 110 + i, x: 30 * Math.cos(a), y: FLAT, z: 6 + 30 * Math.sin(a), radius: 0.8, species: i % 2 }); }
  for (let i = 0; i < 20; i++) { const a = i * Math.PI / 10 + 0.15; trees.push({ index: 120 + i, x: 38 * Math.cos(a), y: FLAT, z: 6 + 38 * Math.sin(a), radius: 0.8, species: i % 2 }); }
  const hemp = [];
  for (let i = 0; i < 20; i++) { const a = i * Math.PI / 10 + 0.35; hemp.push({ id: 'hemp-' + (400 + i), x: 16 * Math.cos(a), y: FLAT, z: 22 + 16 * Math.sin(a), radius: 0.5, scale: 1, yaw: i, variant: i % 3 }); }
  return { resources, trees, hemp };
}
let clientSeq = 0;
function mk(name) {
  const r = new Room(name);
  clearInterval(r.timer);
  r._msgCounts = {};
  r.broadcast = (m) => { if (m && m.t) r._msgCounts[m.t] = (r._msgCounts[m.t] || 0) + 1; };
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt: flat });
  const cat = catalog();
  r.enableWorldView({ heightAt: flat, resources: cat.resources, trees: cat.trees, hemp: cat.hemp });
  for (const h of cat.hemp) r.world.hemp.set(h.id, { alive: true, x: h.x, y: h.y - 0.025, z: h.z, scale: 1, yaw: h.yaw });
  return r;
}
function addClient(r) {
  const id = 'gatherview' + String(++clientSeq).padStart(4, '0');
  const c = { id, name: 'Gather Probe', color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: 'Gather Probe', guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  r.join(c); c.sent.length = 0; c.profile.inventory = new Array(30).fill(null);
  return c;
}
function aim(c, tx, tz) {
  c.player.x = tx; c.player.y = FLAT; c.player.z = tz + 9; c.player.alive = true; c.player.health = 100;
  const eye = [c.player.x, c.player.y + config.ARROW_EYE_HEIGHT, c.player.z];
  const dx = tx - eye[0], dy = FLAT - eye[1], dz = tz - eye[2], dl = Math.hypot(dx, dy, dz);
  c.player.pitch = Math.asin(dy / dl); c.player.headYaw = Math.atan2(-dx, -dz); c.player.yaw = c.player.headYaw;
}

// ---- real-world stock readers (no ledger shortcuts) -----------------------
function physicalStock(r, site) {
  // Delivered: physical stacks in the installed site chest(s) owned by the crew.
  const chest = {};
  for (const s of Object.values(site.ledger.slots || {})) {
    if (!s || !s.uid || !(s.type === 'chest' || s.type === 'small_chest')) continue;
    const d = r.world.deployables.get(s.uid);
    if (!d || !site.crew.includes(d.owner)) continue;
    for (const it of d.state.items || []) if (it && it.count > 0) chest[it.id] = (chest[it.id] || 0) + Number(it.count);
  }
  // Carried: real inventories of the living crew.
  const carried = {};
  for (const id of site.crew) {
    const rec = r.agents.get(id); if (!rec) continue;
    for (const it of rec.inventory || []) if (it && it.count > 0) carried[it.id] = (carried[it.id] || 0) + Number(it.count);
  }
  return { chest, carried };
}
function bagSlots(st) {
  const out = {};
  for (const [id, s] of Object.entries(st.ledger.slots || {})) if (s && s.type === 'sleeping_bag') out[id] = { state: s.state, uid: s.uid || null, assignedBot: s.assignedBot, owner: s.owner || null };
  return out;
}
function bagAvailability(r, st) {
  // How many REAL sleeping bags exist: installed world deployables + carried
  // items + chest stacks. (Installing consumes the item and creates the deployable.)
  let installed = 0;
  for (const s of Object.values(st.ledger.slots || {})) if (s && s.type === 'sleeping_bag' && s.state === 'installed') installed++;
  let inChest = 0, carried = 0;
  for (const d of r.world.deployables.values()) {
    if (!d || !siteCrewHas(st, d.owner) || !(d.type === 'chest' || d.type === 'small_chest')) continue;
    for (const it of d.state.items || []) if (it && it.id === 'sleeping_bag') inChest += Number(it.count) || 0;
  }
  for (const id of st.crew) {
    const rec = r.agents.get(id); if (!rec) continue;
    for (const it of rec.inventory || []) if (it && it.id === 'sleeping_bag') carried += Number(it.count) || 0;
  }
  return { installed, inChest, carried, total: installed + inChest + carried };
}
function siteCrewHas(st, id) { return Array.isArray(st.crew) && st.crew.includes(id); }

// ---- one live build run with full claim/cancel/bag observation ------------
function runBuild(cfg) {
  const r = mk(cfg.name);
  r.enableActivities();
  const events = [];
  const origRecord = r.agents.record.bind(r.agents);
  r.agents.record = (type, data = {}) => {
    const ev = { type, at: fake, seq: events.length, ...data };
    if (type === 'construction:order_cancelled') {
      // State of the PUBLIC site ledger at the instant the runtime records the
      // cancellation (inside _cancelGatherClaim, after _reconcileGatherClaims
      // re-planned from live stock and before any dispatch re-plan): the raw
      // need the reconciler compared the claim against, and the claims that
      // were still in flight at that moment.
      const stNow = r.agents.constructions && typeof r.agents.constructions.get === 'function' ? r.agents.constructions.get(data.siteId) : null;
      ev.rawAtRecord = clone((stNow && stNow.ledger && stNow.ledger.remaining && stNow.ledger.remaining.rawNeeds) || {});
      ev.claimsAtRecord = stNow && stNow.ledger && stNow.ledger.claims ? Object.values(stNow.ledger.claims).map((q) => ({ id: q.id, kind: q.kind, rawItem: q.meta && q.meta.rawItem, exp: Number(q.meta && q.meta.expectedYield) || 0, targets: q.meta && q.meta.targets ? q.meta.targets.length : 0, at: q.at, paused: !!q.paused })) : [];
      // Physical stock at the exact instant the cancellation fires. Later
      // systems in the same game tick can still move/pick up items; comparing
      // those post-tick inventories with the ledger snapshot from reconcile
      // time is a false mismatch whenever a crew action changes an inventory
      // after the reconciler ran.
      ev.stockAtRecord = stNow ? physicalStock(r, stNow) : null;
      ev.ledgerAtRecord = stNow ? { delivered: clone(stNow.ledger.delivered || {}), carried: clone(stNow.ledger.carried || {}) } : null;
    }
    events.push(ev);
    return origRecord(type, data);
  };
  const c = addClient(r); aim(c, 0, 3.0);
  const cat = catalog();
  const payload = { target: [0, FLAT, 3.0], scene: { trees: cat.trees, resources: cat.resources, hemp: cat.hemp, berries: [] } };
  const made = commands.handleChatCommand(r, c, '/team_create ' + cfg.bots + ' blue', payload);
  const res = commands.handleChatCommand(r, c, '/teambuild blue ' + cfg.style + ' ' + cfg.seed, payload);
  const out = { r, c, events, made, res, style: cfg.style, seed: cfg.seed, ok: false };
  if (!made.ok || !res.ok) return out;
  out.ok = true;
  const sid = res.siteId;
  out.siteId = sid;
  out.crew = res.crew.slice();
  const site = () => r.agents.constructions.get(sid);
  const st0 = site();
  out.partsTotal = Object.keys(st0.ledger.parts).length;
  out.slotsTotal = Object.keys(st0.ledger.slots).length;
  out.bagsTotal = Object.values(st0.ledger.slots).filter((s) => s.type === 'sleeping_bag').length;

  const claimLog = new Map();
  const startedClaims = [];
  const cancels = [];
  const doneGathers = [];
  const failedClaims = [];
  const ledgerSamples = [];
  const bagEvents = [];
  let prevBagKey = '';
  let cursor = 0;
  let completeTick = -1;
  let pre = null;

  for (let tick = 0; tick < cfg.maxTicks; tick++) {
    const st = site();
    pre = {
      claims: Object.values(st.ledger.claims).map((q) => ({ id: q.id, kind: q.kind, key: q.key, botId: q.botId, rawItem: q.meta && q.meta.rawItem, exp: Number(q.meta && q.meta.expectedYield) || 0, targets: q.meta && q.meta.targets ? q.meta.targets.slice() : null, at: q.at, paused: !!q.paused })),
      rawNeeds: clone(st.ledger.remaining && st.ledger.remaining.rawNeeds || {}),
      carriedBy: clone(st.ledger.carriedBy || {}),
      delivered: clone(st.ledger.delivered || {}),
      stats: { started: st.stats.ordersStarted, done: st.stats.ordersDone, failed: st.stats.ordersFailed, cancelled: st.stats.ordersCancelled || 0, gathers: st.stats.gathers },
      msgs: clone(r._msgCounts),
      tasks: Object.fromEntries(out.crew.map((id) => { const t = r.botTask(id); return [id, t ? { id: t.id, name: t.name, status: t.status, stepType: t.stepType || null } : null]; })),
    };
    fake += TICK_MS; r.lastTick = fake - TICK_MS; r.tick();
    const st2 = site();
    const newEvents = events.slice(cursor); cursor = events.length;
    const cancelEv = new Map(), failEv = new Map();
    for (const e of newEvents) {
      if (e.type === 'construction:order_cancelled') cancelEv.set(e.jobId, e);
      if (e.type === 'construction:order_failed') failEv.set(e.jobId, e);
    }
    const postClaims = Object.values(st2.ledger.claims);
    const postRaw = clone(st2.ledger.remaining && st2.ledger.remaining.rawNeeds || {});
    const postIds = new Set(postClaims.map((q) => q.id));

    // 1) close out claims that left the ledger this tick.
    for (const rec of claimLog.values()) {
      if (rec.end) continue;
      if (postIds.has(rec.id)) continue;
      rec.endTick = tick;
      if (cancelEv.has(rec.id)) { rec.end = 'cancelled'; rec.endReason = cancelEv.get(rec.id).reason || 'cancelled'; }
      else if (failEv.has(rec.id)) { rec.end = 'failed'; rec.endReason = failEv.get(rec.id).reason || 'failed'; }
      else if ((st2.ledger.events || []).some((e) => e && e.type === 'order_done' && e.claimId === rec.id)) rec.end = 'done';
      else if (postClaims.some((q) => q.id === rec.id)) rec.end = 'active';
      else rec.end = 'dropped';
    }
    // 2) rich records for every cancel event this tick.
    for (const [jobId, e] of cancelEv) {
      const rec = claimLog.get(jobId);
      if (!rec) { if (DEBUG) console.log('DEBUG cancel for unknown claim', jobId, e.key); continue; }
      const item = rec.rawItem;
      const exp = rec.exp || 0;
      const tcount = Math.max(1, rec.targets ? rec.targets.length : 1);
      const avgTarget = exp / tcount;
      // Reconstruct the reconciler's `remain` for this claim from the site
      // ledger as it stood when the runtime recorded the cancellation: raw need
      // for the item at that instant, minus expected yields of older in-flight
      // gather claims for the same item (ordered by claim.at then id, the
      // ledger's own timestamps/ids). That is the exact quantity the matching
      // rule compares: cancel when remain <= 0, or exp > remain + avgTarget.
      const rawAtReconcile = Number((e.rawAtRecord || {})[item] || 0);
      const atRecord = Array.isArray(e.claimsAtRecord) ? e.claimsAtRecord : [];
      const older = atRecord.filter((q) => q.rawItem === item && ((Number(q.at) || 0) < (Number(rec.at) || 0) || ((Number(q.at) || 0) === (Number(rec.at) || 0) && String(q.id).localeCompare(String(rec.id)) < 0)));
      const olderExp = older.reduce((a, q) => a + (Number(q.exp) || 0), 0);
      const remainForClaim = Math.max(0, rawAtReconcile - olderExp);
      const overSized = exp > remainForClaim + avgTarget + 1e-6;
      const needCovered = remainForClaim <= 1e-6;
      const taskNow = r.botTask(rec.botId);
      const postTask = taskNow ? { id: taskNow.id, name: taskNow.name, status: taskNow.status, stepType: taskNow.stepType || null } : null;
      const carriedAtCancel = Number((pre.carriedBy[rec.botId] || {})[item] || 0);
      const physNow = physicalStock(r, st2);
      const stockRealAtCancel = e.stockAtRecord && e.ledgerAtRecord
        ? countsEqual(e.stockAtRecord.chest, e.ledgerAtRecord.delivered) && countsEqual(e.stockAtRecord.carried, e.ledgerAtRecord.carried)
        : (countsEqual(physNow.chest, st2.ledger.delivered) && countsEqual(physNow.carried, st2.ledger.carried));
      const nextClaims = startedClaims.filter((q) => q.botId === rec.botId && !q.end && (q.startTick >= tick) && q.id !== rec.id);
      const info = {
        tick, jobId: rec.id, key: rec.key, botId: rec.botId, rawItem: item, exp, targets: rec.targets ? rec.targets.slice() : [],
        startTick: rec.startTick, claimAt: rec.at,
        rawNeedBefore: Number(pre.rawNeeds[item] || 0), rawAtReconcile, olderExp, remainForClaim, avgTarget, overSized, needCovered,
        rawNeedAfter: Number(postRaw[item] || 0), postRaw: clone(postRaw),
        availableAtCancel: bagAvailability(r, st2), bagsAtCancel: bagSlots(st2), postTask,
        carriedAtCancel, preCarried: clone(pre.carriedBy[rec.botId] || {}), stockRealAtCancel,
        picksBefore: Number(pre.msgs['hemp:pick'] || 0),
        postClaims: postClaims.map((q) => ({ id: q.id, kind: q.kind, botId: q.botId, key: q.key })),
        taskBefore: pre.tasks[rec.botId], nextClaims: nextClaims.map((q) => ({ id: q.id, kind: q.kind, key: q.key, exp: q.exp, targets: q.targets ? q.targets.length : 0 })),
        claimsBefore: pre.claims.map((q) => q.id + ':' + q.kind + ':' + (q.rawItem || '') + ':' + q.exp + '@' + q.at),
        statsBefore: pre.stats,
        statsAfter: { started: st2.stats.ordersStarted, done: st2.stats.ordersDone, failed: st2.stats.ordersFailed, cancelled: st2.stats.ordersCancelled || 0, gathers: st2.stats.gathers },
      };
      rec.cancel = info;
      cancels.push(info);
      if (DEBUG) console.log('DEBUG cancel', JSON.stringify(info));
    }
    // 3) register claims first seen this tick.
    for (const cl of postClaims) {
      if (claimLog.has(cl.id)) { claimLog.get(cl.id).activeTicks++; continue; }
      const meta = cl.meta || {};
      const rec = {
        id: cl.id, kind: cl.kind, key: cl.key, botId: cl.botId, at: cl.at, startTick: tick,
        rawItem: meta.rawItem || null, exp: Number(meta.expectedYield) || 0, targets: Array.isArray(meta.targets) ? meta.targets.slice() : null,
        expectedYield: Number(meta.expectedYield) || 0, startRaw: clone(postRaw), activeTicks: 1, end: null, endTick: null,
      };
      claimLog.set(cl.id, rec); startedClaims.push(rec);
      if (DEBUG && cl.kind === 'gather') console.log('DEBUG start', JSON.stringify({ tick, id: cl.id, bot: cl.botId, key: cl.key, exp: rec.exp, targets: rec.targets, raw: pick(postRaw, [rec.rawItem]) }));
    }
    // 4) gather claims that completed this tick under normal (still-needed) conditions.
    for (const rec of claimLog.values()) {
      if (rec.kind !== 'gather' || rec.end !== 'done' || rec.endTick !== tick) continue;
      if (doneGathers.some((d) => d.id === rec.id)) continue;
      let maxNeed = 0, minNeed = Infinity, everOverSized = false;
      for (let t = rec.startTick; t <= tick; t++) {
        const s = ledgerSamples[t];
        if (!s) continue;
        const need = Number(s.rawNeeds[rec.rawItem] || 0);
        const avg = rec.exp / Math.max(1, rec.targets ? rec.targets.length : 1);
        maxNeed = Math.max(maxNeed, need); minNeed = Math.min(minNeed, need);
        if (rec.exp > need + avg + 1e-6) everOverSized = true;
      }
      doneGathers.push({ id: rec.id, key: rec.key, botId: rec.botId, rawItem: rec.rawItem, exp: rec.exp, targets: rec.targets ? rec.targets.slice() : [], startTick: rec.startTick, endTick: tick, maxNeed, minNeed, everOverSized });
    }
    // 5) per-tick ledger sample (for control gather need history) and bag/task state.
    ledgerSamples[tick] = { rawNeeds: postRaw, delivered: clone(st2.ledger.delivered || {}), carried: clone(st2.ledger.carried || {}), stats: { started: st2.stats.ordersStarted, done: st2.stats.ordersDone, failed: st2.stats.ordersFailed, cancelled: st2.stats.ordersCancelled || 0, gathers: st2.stats.gathers } };
    const bags = bagSlots(st2);
    const bagKey = JSON.stringify(bags);
    if (bagKey !== prevBagKey) {
      prevBagKey = bagKey;
      bagEvents.push({ tick, bags: clone(bags), available: bagAvailability(r, st2), rawCloth: Number(postRaw.cloth || 0), delivered: clone(st2.ledger.delivered || {}), carried: clone(st2.ledger.carried || {}) });
      if (DEBUG) console.log('DEBUG bags', JSON.stringify({ tick, bags, avail: bagAvailability(r, st2), rawCloth: Number(postRaw.cloth || 0) }));
    }
    if (st2.status === 'complete') { completeTick = tick; break; }
  }
  // ---- final physical/ledger snapshot (one settle tick if an in-tick deposit
  // made the ledger one tick behind, as happens in ordinary play).
  const stEnd = site();
  let phys = physicalStock(r, stEnd);
  let settleTicks = 0;
  while (settleTicks < 4 && !(countsEqual(phys.chest, stEnd.ledger.delivered) && countsEqual(phys.carried, stEnd.ledger.carried))) {
    fake += TICK_MS; r.lastTick = fake - TICK_MS; r.tick(); settleTicks++;
    phys = physicalStock(r, site());
  }
  const stF = site();
  const ownedBuilds = [...r.world.builds.values()].filter((b) => siteCrewHas(stF, b.owner));
  const ownedDeploys = [...r.world.deployables.values()].filter((d) => siteCrewHas(stF, d.owner));

  // follow-up evidence for each cancelled claim: what did the freed bot do?
  for (const cn of cancels) {
    const after = startedClaims.filter((q) => q.botId === cn.botId && q.id !== cn.jobId && q.startTick >= cn.tick && q.startTick <= cn.tick + 200);
    cn.followOrders = after.map((q) => ({ id: q.id, tick: q.startTick, kind: q.kind, key: q.key, exp: q.exp, targets: q.targets ? q.targets.length : 0, rawItem: q.rawItem, end: q.end || 'open' }));
    const nextGatherSameItem = after.find((q) => q.kind === 'gather' && q.rawItem === cn.rawItem);
    cn.smallerGatherFollow = nextGatherSameItem ? { id: nextGatherSameItem.id, tick: nextGatherSameItem.startTick, exp: nextGatherSameItem.exp, oldExp: cn.exp, targets: nextGatherSameItem.targets ? nextGatherSameItem.targets.length : 0, oldTargets: cn.targets.length } : null;
    const deliverFollow = after.find((q) => q.kind === 'deliver');
    const endDeliveredItem = Number((stF.ledger.delivered || {})[cn.rawItem] || 0);
    cn.deliverFollow = deliverFollow ? { id: deliverFollow.id, tick: deliverFollow.startTick, carriedAtCancel: cn.carriedAtCancel, deliveredAtEnd: endDeliveredItem, end: deliverFollow.end || 'open' } : null;
    cn.anyFollow = after.length > 0;
  }
  // bag install timeline: slot id -> first tick seen installed, owner of the real deployable
  const bagInstalls = {};
  for (const be of bagEvents) for (const [slotId, b] of Object.entries(be.bags)) {
    if (b.state === 'installed' && !bagInstalls[slotId]) bagInstalls[slotId] = { tick: be.tick, uid: b.uid, assignedBot: b.assignedBot, owner: b.owner, real: !!(b.uid && r.world.deployables.get(b.uid)) };
  }

  return {
    ...out, r, events, claimLog, startedClaims, cancels, doneGathers, bagEvents, bagInstalls, ledgerSamples, physical: phys, settleTicks,
    completeTick, finalSite: stF, finalSnap: r.getConstructionSite(sid), ownedBuilds, ownedDeploys, bagSlots: bagSlots(stF),
    stats: clone(stF.stats), msgs: clone(r._msgCounts), endBagsAvailable: bagAvailability(r, stF),
  };
}

(async () => {
  const realNow = Date.now;
  const origSample = terrain.sampleTerrain;
  terrain.sampleTerrain = flat;
  fake = realNow();
  Date.now = () => fake;
  const t0 = process.hrtime.bigint();
  try {
    // =====================================================================
    // A. 4-crew shed — real /team_create + /teambuild command path
    // =====================================================================
    let A = null;
    {
      A = runBuild({ name: 'gather_reconcile_shed', bots: 4, style: 'shed', seed: 'gather-probe', maxTicks: 7000 });
      const r = A.r, st = A.finalSite, snap = A.finalSnap;
      const crew = A.crew;
      const gatherStarts = A.startedClaims.filter((q) => q.kind === 'gather');
      const gatherCancels = A.cancels.filter((c) => c.rawItem);
      const doneGathers = A.doneGathers;
      const runtimeCancels = A.events.filter((e) => e.type === 'construction:order_cancelled');
      const cancelKindsOk = runtimeCancels.every((e) => e.kind === 'gather' && e.reason === 'gather_need_covered' && e.siteId === A.siteId);
      const everyCancelWasLiveClaim = gatherCancels.length > 0 && gatherCancels.every((c) => { const rec = A.claimLog.get(c.jobId); return rec && rec.startTick <= c.tick && rec.end === 'cancelled'; });
      if (DEBUG) {
        console.log('DEBUG A summary', JSON.stringify({ completeTick: A.completeTick, parts: A.ownedBuilds.length, deploys: A.ownedDeploys.length, gatherStarts: gatherStarts.length, cancels: A.cancels.length, doneGathers: doneGathers.length, stats: A.stats, msgs: { hp: A.msgs['hemp:pick'] } }));
        console.log('DEBUG A cancel table', JSON.stringify(gatherCancels.map((c) => ({ tick: c.tick, bot: c.botId, item: c.rawItem, exp: c.exp, t: c.targets.length, rawAtReconcile: c.rawAtReconcile, olderExp: c.olderExp, remain: c.remainForClaim, over: c.overSized, covered: c.needCovered, carried: c.carriedAtCancel, stockReal: c.stockRealAtCancel, next: c.followOrders.slice(0, 3).map((q) => q.kind + ':' + (q.rawItem || '') + ':' + q.exp + ':' + q.targets) }))));
        console.log('DEBUG A done gathers', JSON.stringify(doneGathers.map((d) => ({ id: d.id, bot: d.botId, item: d.rawItem, exp: d.exp, t: d.targets.length, start: d.startTick, end: d.endTick, maxNeed: d.maxNeed, minNeed: d.minNeed, over: d.everOverSized }))));
      }

      check('A0 real command path: /team_create 4 blue + /teambuild blue shed spawns a 4-bot real crew (field kit issued by the command) and creates an active live-construction site (64 pieces + 10 required deployables); the build then runs to completion on the real Room.tick() loop',
        A.ok && A.made.ok && A.res.ok && A.res.command === 'teambuild' && A.res.style === 'shed' && A.crew.length === 4 && A.partsTotal === 64 && A.slotsTotal === 10 &&
        A.completeTick >= 0 && snap.status === 'complete' && snap.progress.partsInstalled === 64 && snap.progress.partsTotal === 64 && snap.progress.slotsInstalled === 10 && snap.progress.slotsTotal === 10 &&
        A.ownedBuilds.length === 64 && A.ownedDeploys.length === 10 && Object.keys(st.ledger.claims).length === 0,
        { ok: A.ok, made: A.made && A.made.ok, res: A.res && { ok: A.res.ok, style: A.res.style, reason: A.res.reason }, crew: A.crew, parts: A.partsTotal, slots: A.slotsTotal, completeTick: A.completeTick, status: snap && snap.status, progress: snap && snap.progress, owned: [A.ownedBuilds.length, A.ownedDeploys.length] });

      check('A1 STALE GATHER CANCELLED IN THE LIVE LOOP: while the 4-crew shed is building, gather claims started for real raw items are cancelled in flight by the reconciler on a real tick — site.stats.ordersCancelled / ConstructionRuntime stats.ordersCancelled count them, runtime `construction:order_cancelled` events name the same claims (kind gather, reason gather_need_covered), each cancelled claim was previously observed in site.ledger.claims and is gone afterwards, and the cancelled job/worker run is really cancelled and not left lingering',
        A.cancels.length >= 1 && gatherCancels.length >= 1 && A.stats.ordersCancelled === gatherCancels.length && runtimeCancels.length === gatherCancels.length && r.agents.constructions.stats.ordersCancelled === gatherCancels.length &&
        everyCancelWasLiveClaim && cancelKindsOk &&
        gatherCancels.every((c) => { const job = r.agents.jobs.get(c.jobId); const task = r.botTask(c.botId); const rec = A.claimLog.get(c.jobId); return (!job || job.status === 'cancelled') && rec.end === 'cancelled' && !Object.values(st.ledger.claims).some((q) => q.id === c.jobId); }),
        { cancels: gatherCancels.length, statsCancelled: A.stats.ordersCancelled, runtimeCancels: runtimeCancels.length, runtimeStatsCancelled: r.agents.constructions.stats.ordersCancelled, examples: gatherCancels.slice(0, 6).map((c) => ({ tick: c.tick, bot: c.botId, key: c.key, exp: c.exp, rawBefore: c.rawNeedBefore, olderExp: c.olderExp, remain: c.remainForClaim, over: c.overSized, covered: c.needCovered })) });

      const staleOk = gatherCancels.filter((c) => c.exp > 0 && (c.overSized || c.needCovered));
      check('A2 every cancellation really was over-sized or no-longer-needed at the moment it fired: the probe\'s runtime-event listener snapshots the public site ledger at the instant `construction:order_cancelled` fires (inside _cancelGatherClaim, after _reconcileGatherClaims re-planned from live stock) and reconstructs the reconciler\'s remaining need = raw need for the item at that instant minus expected yields of older in-flight claims of the same item; the trip is justified when that remaining need was already zero, or when its expectedYield exceeded remaining need + one average target — ALL ' + gatherCancels.length + ' natural cancellations satisfy one of the two rules; the run includes BOTH a need-covered cloth trip (raw cloth need already 0) and an over-sized wood trip (yield above the remaining wood need + average target)',
        staleOk.length >= 1 && staleOk.length === gatherCancels.length &&
        staleOk.some((c) => c.rawItem === 'cloth' && c.needCovered) &&
        staleOk.some((c) => c.rawItem === 'wood' && c.overSized && c.exp > c.remainForClaim + c.avgTarget),
        { stale: staleOk.length, of: gatherCancels.length, fixed: gatherCancels.filter((c) => !(c.overSized || c.needCovered)).map((c) => ({ tick: c.tick, key: c.key, exp: c.exp, rawAtReconcile: c.rawAtReconcile, olderExp: c.olderExp, remain: c.remainForClaim, avg: c.avgTarget })), samples: gatherCancels.map((c) => ({ tick: c.tick, bot: c.botId, item: c.rawItem, exp: c.exp, targets: c.targets.length, rawAtReconcile: c.rawAtReconcile, olderExp: c.olderExp, remain: c.remainForClaim, avg: +c.avgTarget.toFixed(1), over: c.overSized, covered: c.needCovered })) });

      // Follow-up: freed bot either delivers carried raw (Priority 2) or re-dispatches a smaller batch.
      const deliveredAfterCancel = gatherCancels.filter((c) => c.deliverFollow && c.carriedAtCancel > 0);
      const smallerAfterCancel = gatherCancels.filter((c) => c.smallerGatherFollow && c.smallerGatherFollow.exp < c.smallerGatherFollow.oldExp);
      check('A3 the freed bot returns to useful work: after a cancellation the same bot immediately takes a real Priority-2 deliver order (delivering the raw it had already harvested into the physical site chest) or re-dispatches a smaller gather batch for the same item — the natural shed run shows BOTH: cancelled carried wood/cloth is delivered, and one cancelled 2-tree wood trip is followed by a 1-target smaller wood trip from the same bot',
        deliveredAfterCancel.length >= 1 && smallerAfterCancel.length >= 1 &&
        deliveredAfterCancel.some((c) => c.deliverFollow.end === 'done' || c.deliverFollow.end === 'open') &&
        smallerAfterCancel.some((c) => c.smallerGatherFollow.targets <= c.smallerGatherFollow.oldTargets),
        { delivered: deliveredAfterCancel.slice(0, 5).map((c) => ({ tick: c.tick, bot: c.botId, item: c.rawItem, carried: c.carriedAtCancel, next: c.followOrders.slice(0, 3) })), smaller: smallerAfterCancel.slice(0, 5).map((c) => ({ tick: c.tick, bot: c.botId, item: c.rawItem, old: { exp: c.smallerGatherFollow.oldExp, targets: c.smallerGatherFollow.oldTargets }, next: c.smallerGatherFollow })) });

      // Control: ordinary still-needed gathers are NOT cancelled and complete.
      const controlDone = doneGathers.filter((d) => !d.everOverSized && d.exp > 0 && d.maxNeed >= d.exp && doneGathers);
      check('A4 CONTROL — ordinary still-needed gathers are NOT cancelled: gather claims that completed normally (order done, worker run finished, full yield delivered) stayed within the remaining raw need for their whole lifetime (expected yield never exceeded need + one average target), were never the subject of an order_cancelled event, and their completed count / site.stats.gathers is > 0 — the reconciler is selective, not cancelling every gather',
        controlDone.length >= 1 && A.stats.gathers === doneGathers.length && doneGathers.length >= 1 &&
        doneGathers.every((d) => !A.cancels.some((c) => c.jobId === d.id)) &&
        controlDone.some((d) => d.rawItem === 'wood') && controlDone.some((d) => d.exp >= 750 && d.maxNeed >= d.exp),
        { doneGathers: doneGathers.length, gathersStat: A.stats.gathers, control: controlDone.map((d) => ({ id: d.id, key: d.key, item: d.rawItem, exp: d.exp, targets: d.targets.length, tick: [d.startTick, d.endTick], maxNeed: d.maxNeed })), allDone: doneGathers.map((d) => ({ key: d.key, exp: d.exp, maxNeed: d.maxNeed, over: d.everOverSized })) });

      // Batch caps: no 8-site cloth trip can be issued; wood <= 2 trees; nodes <= 3.
      const capViolations = gatherStarts.filter((q) => {
        const cap = q.rawItem === 'cloth' ? 3 : q.rawItem === 'wood' ? 2 : 3;
        return !q.targets || q.targets.length > cap || q.exp > cap * (q.rawItem === 'cloth' ? 10 : q.rawItem === 'wood' ? 750 : 999);
      });
      const clothStarts = gatherStarts.filter((q) => q.rawItem === 'cloth');
      const woodStarts = gatherStarts.filter((q) => q.rawItem === 'wood');
      check('A5 batch caps: every gather claim the live dispatcher starts respects the new caps — cloth at most 3 hemp plants (<= 30 expected cloth; the old "Gather 80 cloth (8 sites)" trip is impossible), wood at most 2 trees (<= 1500 expected wood), raw nodes at most 3; the run really issues capped cloth and wood batches',
        capViolations.length === 0 && clothStarts.length >= 1 && woodStarts.length >= 1 && clothStarts.every((q) => q.targets.length <= 3 && q.exp <= 30) && woodStarts.every((q) => q.targets.length <= 2 && q.exp <= 1500),
        { gatherStarts: gatherStarts.length, violations: capViolations.map((q) => ({ key: q.key, item: q.rawItem, exp: q.exp, targets: q.targets && q.targets.length })), clothMax: Math.max(0, ...clothStarts.map((q) => q.exp)), woodMax: Math.max(0, ...woodStarts.map((q) => q.exp)) });

      // Raw stock conservation: physical chest == ledger delivered, inventories == carried.
      const endChestOk = countsEqual(A.physical.chest, snap.ledger.delivered);
      const endCarriedOk = countsEqual(A.physical.carried, snap.ledger.carried);
      // Every real chest stack must be owned by a crew member and every installed UID real.
      const realParts = Object.values(snap.ledger.parts).every((p) => p.state === 'installed' && p.uid && r.world.builds.get(p.uid) && crew.includes(r.world.builds.get(p.uid).owner));
      const realSlots = Object.values(snap.ledger.slots).every((s) => s.state === 'installed' && s.uid && r.world.deployables.get(s.uid) && crew.includes(r.world.deployables.get(s.uid).owner));
      const bagSlotsA = Object.values(snap.ledger.slots).filter((s) => s.type === 'sleeping_bag');
      check('A6 raw stock stays real at every cancellation and at completion: at EVERY one of the ' + gatherCancels.length + ' cancellation ticks the physical site chest stacks equal site.ledger.delivered and the crew inventories equal ledger.carried (no virtual stock, nothing lost or duplicated when a trip is cancelled), and the same holds at completion; all 64 installed parts and 10 installed deployables are real world records owned by crew members (every ledger UID resolves), all 4 sleeping bags are physically installed by their assigned placer with real deployables, and stats are clean: ordersDone + ordersFailed === ordersStarted, ordersCancelled counted separately, gathers === completed gather orders',
        endChestOk && endCarriedOk && realParts && realSlots &&
        gatherCancels.length > 0 && gatherCancels.every((c) => c.stockRealAtCancel) &&
        bagSlotsA.length === 4 && bagSlotsA.every((s) => s.state === 'installed' && s.uid && r.world.deployables.get(s.uid) && r.world.deployables.get(s.uid).owner === s.assignedBot) &&
        snap.stats.ordersDone + snap.stats.ordersFailed === snap.stats.ordersStarted && snap.stats.ordersCancelled === gatherCancels.length && snap.stats.gathers === doneGathers.length &&
        A.physical.chest.wood >= 0 && sum(A.physical.chest) === sum(snap.ledger.delivered),
        { chest: A.physical.chest, delivered: snap.ledger.delivered, carried: A.physical.carried, ledgerCarried: snap.ledger.carried, stats: snap.stats, owned: [A.ownedBuilds.length, A.ownedDeploys.length], bags: bagSlotsA.map((s) => ({ id: s.id, assignedBot: s.assignedBot, owner: s.owner, uid: s.uid, real: !!(s.uid && r.world.deployables.get(s.uid)) })), stockRealAtCancels: gatherCancels.filter((c) => c.stockRealAtCancel).length, cancels: gatherCancels.length, settleTicks: A.settleTicks });
    }

    // =====================================================================
    // B. 2-bot compact — the exact bag/assignee stall shape, natural run
    // =====================================================================
    let B = null;
    {
      B = runBuild({ name: 'gather_reconcile_bag', bots: 2, style: 'compact', seed: 'bag-probe', maxTicks: 7000 });
      const r = B.r, st = B.finalSite, snap = B.finalSnap;
      // Find the bag/assignee defusal event: a cloth gather cancelled while the
      // cancelled bot is the assigned placer of an uninstalled sleeping bag and
      // the crew already holds every sleeping bag / raw cloth need is zero.
      const clothCancels = B.cancels.filter((c) => c.rawItem === 'cloth');
      const defusals = [];
      for (const c of clothCancels) {
        // bags assigned to the cancelled bot, at the real slot state on the cancel tick
        const assigned = Object.entries(c.bagsAtCancel || {}).filter(([, b]) => b.assignedBot === c.botId);
        const uninstalledAssigned = assigned.filter(([, b]) => b.state !== 'installed');
        // Only the stall shape: the crew ALREADY holds every crafted sleeping
        // bag (installed + chest + carried === total bags) when the assigned
        // placer's cloth trip is cancelled with raw cloth need 0.
        const allBagsExist = c.availableAtCancel && c.availableAtCancel.total === B.bagsTotal;
        if (uninstalledAssigned.length && c.needCovered && allBagsExist) defusals.push({ cancel: c, assigned: uninstalledAssigned });
      }
      const D = defusals[0] || null;
      const dCancel = D ? D.cancel : null;
      const dSlot = D ? D.assigned[0][0] : null;
      const dAssignedBot = D ? D.assigned[0][1].assignedBot : null;
      const dJob = dCancel ? r.agents.jobs.get(dCancel.jobId) : null;
      const picksAfterCancel = dCancel ? (B.msgs['hemp:pick'] || 0) - (dCancel.picksBefore || 0) : -1;
      const newClothGathersAfter = dCancel ? B.startedClaims.filter((q) => q.kind === 'gather' && q.rawItem === 'cloth' && q.startTick >= dCancel.tick) : [];
      const inst = dSlot ? B.bagInstalls[dSlot] : null;
      const instRec = inst && inst.uid ? r.world.deployables.get(inst.uid) : null;
      const bagReal = !!(instRec && instRec.type === 'sleeping_bag' && instRec.owner === dAssignedBot);
      const allBags = Object.entries(B.bagSlots);
      const cancelToBagTicks = inst && dCancel ? inst.tick - dCancel.tick : -1;
      // What did the freed bot do before installing its bag?
      const botOrdersAfter = dCancel ? B.startedClaims.filter((q) => q.botId === dAssignedBot && q.startTick >= dCancel.tick).sort((a, b) => a.startTick - b.startTick) : [];
      const botAfterBrief = botOrdersAfter.slice(0, 6).map((q) => ({ tick: q.startTick, kind: q.kind, key: q.key, exp: q.exp, end: q.end || 'open' }));
      const deliverAtCancelTick = !!dCancel && botOrdersAfter.some((q) => q.startTick === dCancel.tick && q.kind === 'deliver');
      const taskAfterCancel = dCancel ? dCancel.postTask : null;
      const taskStillGathering = !!(taskAfterCancel && taskAfterCancel.status === 'running' && /gather|forage|hemp/i.test(taskAfterCancel.name || ''));
      if (DEBUG) {
        console.log('DEBUG B summary', JSON.stringify({ completeTick: B.completeTick, stats: B.stats, msgs: { hp: B.msgs['hemp:pick'] }, bagsTotal: B.bagsTotal, bagInstalls: B.bagInstalls, cancels: B.cancels.length, clothCancels: clothCancels.length, defusals: defusals.length }));
        console.log('DEBUG B cloth cancels', JSON.stringify(clothCancels.map((c) => ({ tick: c.tick, bot: c.botId, key: c.key, exp: c.exp, targets: c.targets, rawNeedBefore: c.rawNeedBefore, rawAtReconcile: c.rawAtReconcile, remain: c.remainForClaim, covered: c.needCovered, over: c.overSized, rawAfter: c.rawNeedAfter, carried: c.carriedAtCancel, stockReal: c.stockRealAtCancel, avail: c.availableAtCancel, bags: c.bagsAtCancel, postTask: c.postTask, postClaims: c.postClaims.map((q) => q.id + ':' + q.kind + ':' + q.botId), statsBefore: c.statsBefore, statsAfter: c.statsAfter }))));
        console.log('DEBUG B defusal', JSON.stringify(D && { tick: dCancel.tick, bot: dAssignedBot, slot: dSlot, key: dCancel.key, exp: dCancel.exp, rawAtReconcile: dCancel.rawAtReconcile, rawAfter: dCancel.rawNeedAfter, availableAtCancel: dCancel.availableAtCancel, bagsAtCancel: dCancel.bagsAtCancel, inst, picksAfterCancel, jobStatus: dJob && dJob.status, botOrdersAfter: botAfterBrief }));
      }

      check('B1 live loop reaches the bag/assignee stall shape naturally (no probe-written world state): in the real 2-bot /teambuild compact run, bot-2 — the assigned placer of sleeping bag "sleeping-bag-required-1:2" — is sent by the real dispatcher on a start-of-trip 3-plant/30-cloth gather; while its worker task is still a running gather (not on the deposit step), raw cloth need drops to 0 because BOTH sleeping bags already exist as crafted items held by the crew (available: installed 0 + chest 0 + carried 2 === 2 total bags; bag #2 is not installed and is assigned to the away bot) — the live-condition equivalent of "last bag already crafted/available, its placer off foraging" that used to stall the site for 5m22s',
        B.ok && B.completeTick >= 0 && B.bagsTotal === 2 && clothCancels.length >= 1 && !!D &&
        dCancel.exp === 30 && dCancel.targets.length <= 3 && dCancel.taskBefore && dCancel.taskBefore.status === 'running' && dCancel.taskBefore.stepType !== 'deposit' &&
        dCancel.rawAtReconcile === 0 && dCancel.rawNeedAfter === 0 && dCancel.needCovered &&
        dCancel.availableAtCancel && dCancel.availableAtCancel.total === B.bagsTotal && dCancel.availableAtCancel.installed === 0 && (dCancel.availableAtCancel.carried + dCancel.availableAtCancel.inChest) === B.bagsTotal &&
        dCancel.bagsAtCancel[dSlot] && dCancel.bagsAtCancel[dSlot].state !== 'installed' && dCancel.bagsAtCancel[dSlot].assignedBot === dAssignedBot,
        { ok: B.ok, completeTick: B.completeTick, bagsTotal: B.bagsTotal, clothCancels: clothCancels.length, defusals: defusals.length, chosen: D && { tick: dCancel.tick, bot: dAssignedBot, slot: dSlot, key: dCancel.key, exp: dCancel.exp, targets: dCancel.targets, taskBefore: dCancel.taskBefore, rawNeedBefore: dCancel.rawNeedBefore, rawAtReconcile: dCancel.rawAtReconcile, rawAfter: dCancel.rawNeedAfter, availableAtCancel: dCancel.availableAtCancel, bagsAtCancel: dCancel.bagsAtCancel }, cloth: clothCancels.map((c) => ({ tick: c.tick, bot: c.botId, exp: c.exp, rawNeedBefore: c.rawNeedBefore, rawAtReconcile: c.rawAtReconcile, rawAfter: c.rawNeedAfter, covered: c.needCovered, over: c.overSized })) });

      check('B2 the reconciler defuses the stall: on the very tick raw cloth need hits 0 the live loop cancels that cloth gather (ledger order_cancelled + runtime construction:order_cancelled, reason gather_need_covered, claim removed from the ledger, job cancelled and the bot\'s worker task no longer a running gather/forage) instead of letting the bot walk to the hemp patch; afterwards there is ZERO further hemp picking and NO new cloth gather start for the rest of the build, and the freed bot\'s next order on that same tick is a Priority-2 deliver of what it already carried',
        !!dCancel && clothCancels.some((c) => c.jobId === dCancel.jobId && c.needCovered) &&
        (!dJob || dJob.status === 'cancelled') &&
        !(dCancel.postClaims || []).some((q) => q.id === dCancel.jobId) && (dCancel.postClaims || []).some((q) => q.botId === dAssignedBot && q.kind === 'deliver') &&
        !taskStillGathering && deliverAtCancelTick &&
        dCancel.statsAfter.cancelled === dCancel.statsBefore.cancelled + 1 &&
        B.completeTick >= 0 && picksAfterCancel === 0 && newClothGathersAfter.length === 0 &&
        dCancel.rawAtReconcile === 0 && dCancel.exp === 30,
        { cancel: dCancel && { tick: dCancel.tick, bot: dCancel.botId, key: dCancel.key, exp: dCancel.exp, targets: dCancel.targets, reason: dCancel.endReason, rawAtReconcile: dCancel.rawAtReconcile, rawAfter: dCancel.rawNeedAfter, statsBefore: dCancel.statsBefore, statsAfter: dCancel.statsAfter, jobStatus: dJob && dJob.status, postTask: taskAfterCancel, postClaims: dCancel.postClaims }, picksAfterCancel, newClothGathersAfter: newClothGathersAfter.map((q) => ({ tick: q.startTick, bot: q.botId, key: q.key })), botOrdersAfter: botAfterBrief, hempPicksTotal: B.msgs['hemp:pick'] });

      check('B3 the bag gets installed and the site completes without another long foraging trip: the defused bot returns, installs its OWN assigned sleeping bag with a real owned world deployable (the bag is no longer stuck in the chest while its placer forages), and the compact bunk finishes 10/10 parts + 6/6 deployables; all bags are real installed deployables owned by their assigned placer; the physical chest/inventories match the ledger at completion',
        B.completeTick >= 0 && snap.status === 'complete' && snap.progress.partsInstalled === 10 && snap.progress.partsTotal === 10 && snap.progress.slotsInstalled === 6 && snap.progress.slotsTotal === 6 &&
        // Still-needed wood trips are no longer cancelled mid-walk (anti-
        // oscillation); this can delay the freed bot's own bag install by a
        // few short trips (observed ~880 ticks of fake time) but it is never
        // stranded behind an 8-plant forage (the old 5m+ bug). Bound it at
        // 1100 ticks instead of the old 400-tick right-sizing schedule.
        !!inst && bagReal && inst.assignedBot === dAssignedBot && inst.owner === dAssignedBot && inst.tick > dCancel.tick && cancelToBagTicks <= 1100 &&
        allBags.length === 2 && allBags.every(([, b]) => b.state === 'installed' && b.uid && r.world.deployables.get(b.uid) && r.world.deployables.get(b.uid).owner === b.assignedBot) &&
        B.ownedBuilds.length === 10 && B.ownedDeploys.length === 6 && Object.keys(st.ledger.claims).length === 0 &&
        countsEqual(B.physical.chest, snap.ledger.delivered) && countsEqual(B.physical.carried, snap.ledger.carried) &&
        snap.stats.ordersDone + snap.stats.ordersFailed === snap.stats.ordersStarted,
        { completeTick: B.completeTick, status: snap && snap.status, progress: snap && snap.progress, inst, instRec: instRec && { uid: instRec.uid, type: instRec.type, owner: instRec.owner }, cancelTick: dCancel && dCancel.tick, cancelToBagTicks, bags: allBags.map(([id, b]) => ({ id, assignedBot: b.assignedBot, owner: b.owner, uid: b.uid, real: !!(b.uid && r.world.deployables.get(b.uid)) })), owned: [B.ownedBuilds.length, B.ownedDeploys.length], chest: B.physical.chest, delivered: snap && snap.ledger.delivered, carried: B.physical.carried, ledgerCarried: snap && snap.ledger.carried, stats: snap && snap.stats, settleTicks: B.settleTicks });
    }
  } catch (e) {
    check('probe completed without unexpected exception', false, e && e.stack || String(e));
  } finally {
    Date.now = realNow;
    terrain.sampleTerrain = origSample;
  }
  const wall = Number(process.hrtime.bigint() - t0) / 1e6;
  const failed = checks.filter((c) => !c).length;
  console.log('WALL ' + wall.toFixed(0) + ' ms');
  console.log((failed ? failed + ' FAILURES ' : 'ALL PASS ') + (checks.length - failed) + '/' + checks.length);
  process.exit(failed ? 1 : 0);
})();
