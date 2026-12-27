'use strict';
// Phase 5 production slice: deterministic physical supply contracts and
// recipe-driven hand-craft bills.
// A BasePlan authors real yard chest targets and source nodes, plus optional
// `bills` naming a real craft recipe and how many of its output should end up
// in a real chest. The manager reads live stock, expands each bill with the
// pure ProductionPlanner, creates priority job records with reservations,
// assigns idle workers through WorkerRunner, monitors their real task results
// and replenishes deficits again if stock is removed later. Craft bills run
// the real timed craft action after the worker has physically withdrawn every
// ingredient; the worker deposits the product back into the chest. It never
// moves an item itself. Smelting/furnace chains remain a later slice.
const rules = require('../../shared/game-rules');
const pieces = require('../../shared/building-pieces');
const config = require('../config');
const furnace = require('../furnace');
const { cleanText } = require('../util');
const { countInventory } = require('./actions');
const { JobBoard } = require('./jobs');
const { ProductionPlanner } = require('./production');
const { MAX_STEPS } = require('./worker');

function storageCount(items, id) { let n = 0; for (const s of items || []) if (s && s.id === id) n += s.count; return n; }
function stockAt(room, uid, id) { const c = room.world.deployables.get(uid); return c && c.state && Array.isArray(c.state.items) ? storageCount(c.state.items, id) : 0; }

class BaseManager {
  constructor(room, runtime, plan, options = {}) {
    this.room = room; this.runtime = runtime; this.board = options.board || runtime.jobs || new JobBoard(options);
    this.id = ''; this.plan = null; this.running = false; this.complete = false; this.startedAt = null; this.completedAt = null;
    // A passive ledger (used by the armament runtime when the post-build TeamSteward
    // owns day-to-day production) records live stock targets/bills/readiness but
    // never claims jobs or moves workers itself.
    this.passive = !!(plan && plan.passive === true);
    this.failures = new Map(); this.cycle = 0; this.lastError = null;
    this.bills = new Map(); this.buildOrders = new Map();
    this.stats = { jobsCreated: 0, jobsCompleted: 0, jobsFailed: 0, stockRemoved: 0, complete: 0, billsCompleted: 0, buildsCompleted: 0 };
    this._load(plan, options);
  }
  _load(plan, options = {}) {
    if (!plan || typeof plan !== 'object' || Array.isArray(plan)) throw new Error('BasePlan required');
    const id = cleanText(plan.id, 48, 'base-plan-' + (this.runtime.baseManagers.size + 1));
    if (this.runtime.baseManagers.has(id)) throw new Error('duplicate BasePlan id');
    this.id = id;
    const targets = [];
    for (const t of Array.isArray(plan.targets) ? plan.targets : []) {
      if (!t || typeof t.containerUid !== 'string' || !t.items || typeof t.items !== 'object') continue;
      const items = {};
      for (const [item, qty] of Object.entries(t.items)) if (rules.ITEMS[item] && Number.isFinite(Number(qty)) && Number(qty) > 0) items[item] = Math.floor(Number(qty));
      if (Object.keys(items).length) targets.push({ containerUid: t.containerUid, items });
    }
    const sources = [];
    for (const s of Array.isArray(plan.sources) ? plan.sources : []) {
      if (!s || typeof s.resourceId !== 'string') continue;
      const state = this.runtime.worldView.resourceState(s.resourceId);
      if (!state) continue;
      for (const item of (Array.isArray(s.items) ? s.items : [s.itemId || s.item]).filter(Boolean)) {
        if (rules.ITEMS[item] && rules.RESOURCE_TYPES[state.type].rewards[item] > 0) sources.push({ resourceId: state.id, itemId: item });
      }
    }
    // Tree sources: entries in `sources` (or plan.treeSources) with a
    // `treeIndex`/`treeId` cover the raw item `wood` via real axe chopping.
    const treeSources = [];
    for (const s of [...(Array.isArray(plan.sources) ? plan.sources : []), ...(Array.isArray(plan.treeSources) ? plan.treeSources : [])]) {
      if (!s || typeof s !== 'object') continue;
      if (s.treeIndex === undefined && s.treeId === undefined) continue;
      const index = Number(s.treeIndex !== undefined ? s.treeIndex : String(s.treeId).replace(/^tree-/, ''));
      const state = this.runtime.worldView.treeState(index);
      if (!state) continue;
      for (const item of (Array.isArray(s.items) ? s.items : [s.itemId || s.item || 'wood']).filter(Boolean)) if (item === 'wood') treeSources.push({ treeIndex: state.index, itemId: 'wood' });
    }
    // Bills are one-shot desired-stock orders for produced items. Each names
    // a real CRAFT_RECIPES recipe (hand craft) or a real FURNACE_RECIPES output
    // (smelt), an output count and the real chest that supplies ingredients
    // and receives the product. The chest defaults to the first authored
    // target container; smelt bills use plan.furnaceUid or their own.
    const bills = [];
    for (let i = 0; i < (Array.isArray(plan.bills) ? plan.bills : []).length; i++) {
      const raw = plan.bills[i];
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const rid = raw.recipeId !== undefined ? raw.recipeId : raw.recipe;
      const wantedName = raw.itemId || raw.item;
      const recipe = rules.CRAFT_RECIPES.find((r) => r.id === rid) || (wantedName ? rules.CRAFT_RECIPES.find((r) => r.outId === wantedName) : null);
      let itemId, recipeId;
      if (recipe) { itemId = recipe.outId; recipeId = recipe.id; }
      else {
        const candidate = wantedName !== undefined ? wantedName : rid;
        if (!Object.values(config.FURNACE_RECIPES).some((r) => r.output === candidate)) continue;
        itemId = candidate; recipeId = null;
      }
      const listed = Array.isArray(raw.containerUids) ? raw.containerUids.filter((u) => typeof u === 'string' && u) : null;
      const containerUid = listed && listed.length ? listed[0] : (typeof raw.containerUid === 'string' && raw.containerUid ? raw.containerUid : (targets[0] && targets[0].containerUid));
      if (!containerUid) continue;
      const containerUids = [...new Set([containerUid, ...(listed || [])])];
      const defaultCount = recipe ? recipe.outCount : 1;
      const count = raw.count !== undefined ? Math.floor(Number(raw.count)) : defaultCount;
      if (!Number.isSafeInteger(count) || count <= 0) continue;
      const bid = cleanText(raw.id || ('bill-' + (bills.length + 1)), 48, 'bill-' + (bills.length + 1));
      if (bills.some((b) => b.id === bid)) continue;
      const furnaceUid = typeof raw.furnaceUid === 'string' && raw.furnaceUid ? raw.furnaceUid : (typeof plan.furnaceUid === 'string' && plan.furnaceUid ? plan.furnaceUid : null);
      const after = [...new Set((Array.isArray(raw.after) ? raw.after : []).map((x) => cleanText(x, 48, '')).filter(Boolean))];
      bills.push({ id: bid, recipeId, itemId, count, containerUid, containerUids, furnaceUid, after });
    }
    // Build orders: authored blueprint pads. Each builds a real foundation
    // (requires build_plan in the worker or its supply chest) and then places
    // deployables on it (furnace/chest/small_chest, item withdrawn from the
    // optional containerUid supply chest when not already carried).
    const builds = [];
    for (let i = 0; i < (Array.isArray(plan.builds) ? plan.builds : []).length; i++) {
      const raw = plan.builds[i]; if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
      const f = raw.foundation && typeof raw.foundation === 'object' ? raw.foundation : raw;
      const ftype = f.type || f.piece || 'foundation_sq';
      if (!['foundation_sq', 'foundation_tri'].includes(ftype) || !Number.isFinite(Number(f.x)) || !Number.isFinite(Number(f.z))) continue;
      const deploy = [];
      for (const d of Array.isArray(raw.deploy) ? raw.deploy : []) {
        if (!d || !['furnace', 'chest', 'small_chest'].includes(d.type) || !Number.isFinite(Number(d.x)) || !Number.isFinite(Number(d.z))) continue;
        deploy.push({ type: d.type, x: Number(d.x), z: Number(d.z), yaw: Number.isFinite(Number(d.yaw)) ? Number(d.yaw) : 0 });
      }
      const bid = cleanText(raw.id || ('build-' + (builds.length + 1)), 48, 'build-' + (builds.length + 1));
      if (builds.some((b) => b.id === bid)) continue;
      builds.push({ id: bid, foundation: { type: ftype, x: Number(f.x), z: Number(f.z), yaw: Number.isFinite(Number(f.yaw)) ? Number(f.yaw) : 0 }, deploy,
        containerUid: typeof raw.containerUid === 'string' && raw.containerUid ? raw.containerUid : null });
    }
    this.plan = { id, name: cleanText(plan.name || id, 64, id), workers: (Array.isArray(plan.workers) ? plan.workers : []).map(String).slice(0, 16), targets, sources, treeSources, bills, builds,
      priority: Number.isFinite(Number(plan.priority)) ? Number(plan.priority) : 10,
      batchHits: Math.max(1, Math.min(rules.RESOURCE_NODE_HITS, Math.floor(Number(options.batchHits !== undefined ? options.batchHits : plan.batchHits !== undefined ? plan.batchHits : 4)) || 4)),
      speed: Math.max(0.1, Math.min(12, Number(options.speed !== undefined ? options.speed : plan.speed) || 2.5)),
      ttlMs: Math.max(200, Number(options.ttlMs !== undefined ? options.ttlMs : plan.ttlMs) || 30000),
      maxAttempts: Math.max(1, Math.min(10, Math.floor(Number(plan.maxAttempts) || 2))),
      returnStand: plan.returnStand && Number.isFinite(Number(plan.returnStand.x)) && Number.isFinite(Number(plan.returnStand.z)) ? { x: Number(plan.returnStand.x), z: Number(plan.returnStand.z) } : null,
      returnStands: Object.fromEntries(Object.entries(plan.returnStands && typeof plan.returnStands === 'object' ? plan.returnStands : {}).filter(([, v]) => v && Number.isFinite(Number(v.x)) && Number.isFinite(Number(v.z))).map(([k, v]) => [k, { x: Number(v.x), z: Number(v.z) }])) };
    for (const b of bills) this.bills.set(b.id, { ...b, status: 'open', jobId: null, attempts: 0, gap: null, gapDetail: null, completedAt: null, aggregate: false });
    for (const b of builds) this.buildOrders.set(b.id, { ...b, status: 'open', jobId: null, attempts: 0, gap: null, completedAt: null, resultUid: null });
    this.running = true; this.startedAt = Date.now(); this.runtime.baseManagers.set(id, this);
  }

  // Add a one-shot bill while the manager is already running. Used by the
  // autonomous Phase 7 campaign to send a worker back to productive work only
  // after its base has armed its defending squad from produced stock.
  addBill(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const rid = raw.recipeId !== undefined ? raw.recipeId : raw.recipe;
    const wantedName = raw.itemId || raw.item;
    const recipe = rules.CRAFT_RECIPES.find((r) => r.id === rid) || (wantedName ? rules.CRAFT_RECIPES.find((r) => r.outId === wantedName) : null);
    let itemId, recipeId;
    if (recipe) { itemId = recipe.outId; recipeId = recipe.id; }
    else {
      const candidate = wantedName !== undefined ? wantedName : rid;
      if (!Object.values(config.FURNACE_RECIPES).some((r) => r.output === candidate)) return null;
      itemId = candidate; recipeId = null;
    }
    const listed = Array.isArray(raw.containerUids) ? raw.containerUids.filter((u) => typeof u === 'string' && u) : null;
    const containerUid = listed && listed.length ? listed[0] : (typeof raw.containerUid === 'string' && raw.containerUid ? raw.containerUid : (this.plan.targets[0] && this.plan.targets[0].containerUid));
    if (!containerUid) return null;
    const containerUids = [...new Set([containerUid, ...(listed || [])])];
    const defaultCount = recipe ? recipe.outCount : 1;
    const count = raw.count !== undefined ? Math.floor(Number(raw.count)) : defaultCount;
    if (!Number.isSafeInteger(count) || count <= 0) return null;
    const bid = cleanText(raw.id || ('bill-' + (this.bills.size + 1)), 48, 'bill-' + (this.bills.size + 1));
    if (this.bills.has(bid)) return null;
    const furnaceUid = typeof raw.furnaceUid === 'string' && raw.furnaceUid ? raw.furnaceUid : (this.plan.furnaceUid || null);
    const after = [...new Set((Array.isArray(raw.after) ? raw.after : []).map((x) => cleanText(x, 48, '')).filter(Boolean))];
    const bill = { id: bid, recipeId, itemId, count, containerUid, containerUids, furnaceUid, after };
    this.plan.bills.push(bill);
    this.bills.set(bid, { ...bill, status: 'open', jobId: null, attempts: 0, gap: null, gapDetail: null, completedAt: null, aggregate: false });
    this.room.agents.record('manager:bill_added', { manager: this.id, billId: bid, recipeId, itemId, count, containerUid, after });
    return { ...bill };
  }

  _yieldForHits(state, itemId, hits) {
    const total = rules.RESOURCE_TYPES[state.type].rewards[itemId] || 0, start = state.hitsTaken || 0;
    let gained = 0;
    for (let k = start + 1; k <= Math.min(rules.RESOURCE_NODE_HITS, start + hits); k++) gained += Math.floor(total * k / rules.RESOURCE_NODE_HITS) - Math.floor(total * (k - 1) / rules.RESOURCE_NODE_HITS);
    return gained;
  }
  stock() {
    const out = {};
    for (const t of this.plan.targets) for (const [item, want] of Object.entries(t.items)) {
      const key = t.containerUid + '|' + item; out[key] = { containerUid: t.containerUid, itemId: item, want, have: stockAt(this.room, t.containerUid, item) };
    }
    return out;
  }
  // Phase 7 readiness check: compare an authored requirement list (for example
  // a raid strike package) with the live contents of this manager's real
  // target containers. Nothing is reserved or moved; the result is a detached
  // report rebuilt from room.world on every call. `requirements` accepts
  // [{ itemId, count }], { itemId: count } or { items: [...] }.
  readiness(requirements, options = {}) {
    const wanted = [];
    const add = (itemId, count) => {
      if (typeof itemId !== 'string' || !rules.ITEMS[itemId]) return;
      const n = Math.floor(Number(count));
      if (!Number.isFinite(n) || n <= 0) return;
      const found = wanted.find((w) => w.itemId === itemId);
      if (found) found.want += n; else wanted.push({ itemId, want: n });
    };
    if (Array.isArray(requirements)) {
      for (const r of requirements) if (r && typeof r === 'object') add(r.itemId !== undefined ? r.itemId : r.id, r.count !== undefined ? r.count : r.want);
    } else if (requirements && typeof requirements === 'object') {
      if (Array.isArray(requirements.items)) {
        for (const r of requirements.items) if (r && typeof r === 'object') add(r.itemId !== undefined ? r.itemId : r.id, r.count !== undefined ? r.count : r.want);
      } else {
        for (const [itemId, count] of Object.entries(requirements)) add(itemId, count);
      }
    }
    const listed = Array.isArray(options.containerUids) ? options.containerUids.filter((u) => typeof u === 'string' && u) : null;
    let containers;
    if (listed && listed.length) containers = [...new Set(listed)];
    else {
      // Stock managers may declare storage through plan.targets and/or through
      // their bills' containerUid/containerUids. Use every real chest they
      // already name; a manager with neither simply has no stock.
      const uids = [];
      for (const t of this.plan.targets) uids.push(t.containerUid);
      for (const b of this.bills.values()) { uids.push(b.containerUid); if (Array.isArray(b.containerUids)) uids.push(...b.containerUids); }
      containers = [...new Set(uids.filter((u) => typeof u === 'string' && u))];
    }
    const items = wanted.map(({ itemId, want }) => {
      let have = 0;
      for (const uid of containers) have += stockAt(this.room, uid, itemId);
      return { itemId, want, have, missing: Math.max(0, want - have) };
    });
    return JSON.parse(JSON.stringify({ ready: items.every((i) => i.missing === 0), checkedAt: Date.now(), containers, items, missing: items.filter((i) => i.missing > 0) }));
  }
  _activeJobs() { return this.board.list().filter((j) => j.planId === this.id && ['pending', 'ready', 'claimed', 'running'].includes(j.status)); }
  _failKey(sourceId, itemId) { return sourceId + '|' + itemId; }
  _allSources() { return this.plan.sources.concat(this.plan.treeSources || []); }
  _sourceKey(src) { return src.treeIndex !== undefined ? 'tree:' + src.treeIndex : src.resourceId; }
  _inflight() { const out = {}; for (const j of this._activeJobs()) if (j.type === 'gather_deliver') { const k = j.params.containerUid + '|' + j.params.itemId; out[k] = (out[k] || 0) + (j.params.expectedQuantity || 0); } return out; }

  _createJobs() {
    this.board.refresh();
    const inflight = this._inflight(), reserved = new Set(this.board.activeReservations().filter((r) => r.kind === 'resource' || r.kind === 'tree').map((r) => r.key));
    for (const t of this.plan.targets) for (const [item, want] of Object.entries(t.items)) {
      let deficit = want - stockAt(this.room, t.containerUid, item) - (inflight[t.containerUid + '|' + item] || 0);
      while (deficit > 0) {
        let chosen = null;
        for (const src of this._allSources()) {
          const skey = this._sourceKey(src);
          if (src.itemId !== item || reserved.has(skey) || (this.failures.get(this._failKey(skey, item)) || 0) >= this.plan.maxAttempts) continue;
          const state = src.treeIndex !== undefined ? this.runtime.worldView.treeState(src.treeIndex) : this.runtime.worldView.resourceState(src.resourceId);
          if (!state || !state.alive || state.health <= 0) continue;
          const hits = Math.min(this.plan.batchHits, state.health);
          const expected = src.treeIndex !== undefined ? hits * rules.TREE_WOOD_PER_HIT : this._yieldForHits(state, item, hits);
          if (expected <= 0) continue;
          chosen = { src, skey, state, hits, expected };
          // Prefer sources whose batch does not wildly overshoot a nearly met stock target only after matching.
          if (expected >= deficit) break;
        }
        if (!chosen) break;
        const job = this.board.addJob({ type: 'gather_deliver', label: 'Gather ' + item + ' from ' + chosen.skey + ' → ' + t.containerUid,
          priority: this.plan.priority, plan: this.id, params: chosen.src.treeIndex !== undefined ? { itemId: item, treeIndex: chosen.src.treeIndex, nodeType: 'tree', hits: chosen.hits, expectedQuantity: chosen.expected, containerUid: t.containerUid } : { itemId: item, resourceId: chosen.src.resourceId, nodeType: chosen.state.type, hits: chosen.hits, expectedQuantity: chosen.expected, containerUid: t.containerUid } });
        if (!job) break;
        const reservation = this.board.reserve({ jobId: job.id, kind: chosen.src.treeIndex !== undefined ? 'tree' : 'resource', key: chosen.skey, quantity: chosen.hits, ttlMs: this.plan.ttlMs });
        if (!reservation) { this.board.cancel(job.id, 'source_unavailable'); break; }
        reserved.add(chosen.skey); inflight[t.containerUid + '|' + item] = (inflight[t.containerUid + '|' + item] || 0) + chosen.expected;
        deficit -= chosen.expected; this.stats.jobsCreated++; this.cycle++;
        this.room.agents.record('manager:job_created', { manager: this.id, jobId: job.id, sourceKey: chosen.skey, itemId: item, expected: chosen.expected });
      }
    }
  }

  // Pure read of one bill against the live chest: ProductionPlanner expands
  // the wanted output through the real craft/furnace recipes, consuming the
  // chest's current stock first. Only plans whose inputs are already physically
  // present are executable here; everything else is an explicit bill gap
  // rather than a fabricated job.
  // Chest output-slot reservation helper: how many NEW chest slots the final
  // bill output still needs (partial stacks of the same item absorb part).
  _billOutputSlots(uid, itemId, count) {
    const box = this.room.world.deployables.get(uid);
    const items = box && box.state && Array.isArray(box.state.items) ? box.state.items : [];
    const stack = Math.max(1, (rules.ITEMS[itemId] && rules.ITEMS[itemId].stack) || 1);
    let need = count;
    for (const s of items) if (s && s.id === itemId && s.count < stack) need -= Math.min(stack - s.count, need);
    return need > 0 ? Math.ceil(need / stack) : 0;
  }
  _chestStock(containerUid) {
    const chest = this.room.world.deployables.get(containerUid), stock = {};
    if (chest && chest.state && Array.isArray(chest.state.items)) for (const s of chest.state.items) if (s && s.id) stock[s.id] = (stock[s.id] || 0) + s.count;
    return stock;
  }
  _planBill(bill, stockOverride) {
    const chest = this.room.world.deployables.get(bill.containerUid);
    if (!chest || (chest.type !== 'chest' && chest.type !== 'small_chest')) return { blocked: 'unknown_container' };
    const stock = stockOverride || this._chestStock(bill.containerUid);
    const plan = new ProductionPlanner({ stock }).plan({ [bill.itemId]: bill.count });
    if (plan.gaps.length) return { blocked: 'no_production_route', gaps: plan.gaps };
    if (Object.keys(plan.rawNeeds).length) return { blocked: 'raw_materials_needed', rawNeeds: plan.rawNeeds };
    if (!plan.operations.length) return { alreadyStocked: true };
    if (plan.operations.some((o) => o.kind !== 'craft' && o.kind !== 'smelt')) return { blocked: 'unsupported_operation' };
    const ops = [];
    let steps = 0, smeltCharcoal = 0, craftCharcoal = 0, craftBatches = 0;
    for (const op of plan.operations) {
      if (op.kind === 'smelt') {
        const count = op.batches, fuelWood = Math.ceil(op.fuelWood - 1e-9);
        // Both real ore slots may be filled: up to MAX_STACK per slot. The
        // worker splits the load across slot 0 and slot 1 explicitly at dispatch.
        if (count > rules.MAX_STACK * 2 || fuelWood > config.FURNACE_WOOD_CAPACITY) return { blocked: 'smelt_too_large' };
        ops.push({ kind: 'smelt', input: op.input, output: op.output, count, fuelWood, burnSeconds: op.burnSeconds, charcoalProduced: op.charcoalProduced });
        steps += 10; smeltCharcoal += op.charcoalProduced;
      } else {
        ops.push({ kind: 'craft', recipeId: op.recipeId, batches: op.batches, output: op.output, outputCount: op.outputCount, cost: { ...op.cost } });
        steps += Object.keys(op.cost).length + op.batches + 1;
        craftBatches += op.batches; craftCharcoal += (op.cost && op.cost.charcoal) || 0;
      }
    }
    // Charcoal demanded by crafts beyond the smelt coproduct + chest stock is
    // physically burned from the fuel wood the planner already accounted for.
    const extraCharcoal = craftCharcoal - smeltCharcoal - (Number(stock.charcoal) || 0);
    if (extraCharcoal > 0) {
      const wood = Math.ceil(extraCharcoal / config.FURNACE_CHARCOAL_PER_WOOD - 1e-9);
      if (wood > config.FURNACE_WOOD_CAPACITY) return { blocked: 'smelt_too_large' };
      ops.push({ kind: 'burn', output: 'charcoal', count: extraCharcoal, wood, burnSeconds: wood / config.FURNACE_WOOD_PER_SECOND });
      steps += 6;
    }
    if (ops.some((o) => o.kind === 'smelt' || o.kind === 'burn')) {
      const furnace = bill.furnaceUid ? this.room.world.deployables.get(bill.furnaceUid) : null;
      if (!furnace || furnace.type !== 'furnace') return { blocked: 'unknown_furnace' };
    }
    if (steps > MAX_STEPS) return { blocked: 'bill_too_large', steps };
    // Run every smelt + charcoal burn before any craft: the planner credits the
    // charcoal coproduct of ALL smelts (e.g. the metal smelt for rifle ammo)
    // toward gunpowder crafts, so the physical charcoal must exist first.
    const ordered = [...ops.filter((o) => o.kind === 'smelt'), ...ops.filter((o) => o.kind === 'burn'), ...ops.filter((o) => o.kind === 'craft')];
    return { ops: ordered, steps, batches: craftBatches };
  }

  // Cover a bill's missing raw inputs with real gather_deliver subjobs against
  // the plan's configured live sources, depositing into the bill's own chest.
  // Returns true only when every raw need is covered by existing reservations
  // or fresh jobs; otherwise leaves the gap visible.
  _coverBillRawNeeds(bill, rawNeeds) {
    const inflight = this._inflight();
    const reserved = new Set(this.board.activeReservations().filter((r) => r.kind === 'resource' || r.kind === 'tree').map((r) => r.key));
    let covered = true;
    for (const [item, want] of Object.entries(rawNeeds)) {
      let deficit = want - (inflight[bill.containerUid + '|' + item] || 0);
      if (deficit <= 0) continue;
      while (deficit > 0) {
        let chosen = null;
        for (const src of this._allSources()) {
          const skey = this._sourceKey(src);
          if (src.itemId !== item || reserved.has(skey) || (this.failures.get(this._failKey(skey, item)) || 0) >= this.plan.maxAttempts) continue;
          const state = src.treeIndex !== undefined ? this.runtime.worldView.treeState(src.treeIndex) : this.runtime.worldView.resourceState(src.resourceId);
          if (!state || !state.alive || state.health <= 0) continue;
          const hits = Math.min(this.plan.batchHits, state.health);
          const expected = src.treeIndex !== undefined ? hits * rules.TREE_WOOD_PER_HIT : this._yieldForHits(state, item, hits);
          if (expected <= 0) continue;
          chosen = { src, skey, state, hits, expected };
          if (expected >= deficit) break;
        }
        if (!chosen) { covered = false; break; }
        const job = this.board.addJob({ type: 'gather_deliver', label: 'Gather ' + item + ' from ' + chosen.skey + ' → ' + bill.containerUid,
          priority: this.plan.priority, plan: this.id, params: chosen.src.treeIndex !== undefined ? { itemId: item, treeIndex: chosen.src.treeIndex, nodeType: 'tree', hits: chosen.hits, expectedQuantity: chosen.expected, containerUid: bill.containerUid, billId: bill.id } : { itemId: item, resourceId: chosen.src.resourceId, nodeType: chosen.state.type, hits: chosen.hits, expectedQuantity: chosen.expected, containerUid: bill.containerUid, billId: bill.id } });
        if (!job) { covered = false; break; }
        const reservation = this.board.reserve({ jobId: job.id, kind: chosen.src.treeIndex !== undefined ? 'tree' : 'resource', key: chosen.skey, quantity: chosen.hits, ttlMs: this.plan.ttlMs });
        if (!reservation) { this.board.cancel(job.id, 'source_unavailable'); covered = false; break; }
        reserved.add(chosen.skey); inflight[bill.containerUid + '|' + item] = (inflight[bill.containerUid + '|' + item] || 0) + chosen.expected;
        deficit -= chosen.expected; this.stats.jobsCreated++; this.cycle++;
        this.room.agents.record('manager:job_created', { manager: this.id, jobId: job.id, sourceKey: chosen.skey, itemId: item, expected: chosen.expected, billId: bill.id });
      }
      if (deficit > 0) covered = false;
    }
    return covered;
  }

  _createBillJobs() {
    for (const bill of this.bills.values()) {
      if (bill.status === 'complete') continue;
      // Multi-level bill dependency chains: a bill may name prerequisite
      // bills in `after: [billId...]`. Until every prerequisite is complete
      // (its outputs physically deposited in the shared chest by its own
      // job), this bill stays `waiting` with gap waiting_deps and no job is
      // created/reserved for it. Unknown prerequisite ids also stay waiting.
      const after = Array.isArray(bill.after) ? bill.after.map(String) : [];
      const unmet = after.filter((id) => { const d = this.bills.get(id); return !d || d.status !== 'complete'; });
      if (unmet.length) { bill.status = 'waiting'; bill.gap = 'waiting_deps'; bill.gapDetail = { after: unmet }; continue; }
      if (this._activeJobs().some((j) => j.type === 'craft_bill' && j.params.billId === bill.id)) continue;
      if ((this.failures.get('bill|' + bill.id) || 0) >= this.plan.maxAttempts) { bill.status = 'failed'; bill.gap = bill.gap || 'attempts_exhausted'; continue; }
      // Multi-container sourcing: candidates are the bill's authored
      // containerUids (or just containerUid). Skip candidates another active
      // bill already holds; rank the rest by rule — fully executable live
      // stock first, then raw-need plans whose missing inputs are sourceable
      // (gather deps), then other blocked plans (authored order breaks ties).
      // The chosen chest becomes the bill's container for this attempt.
      const candidates = (Array.isArray(bill.containerUids) && bill.containerUids.length ? bill.containerUids : [bill.containerUid])
        .filter((uid) => !this.board.activeReservations().some((r) => r.kind === 'craft_container' && r.key === uid));
      if (!candidates.length) { bill.status = 'blocked'; bill.gap = 'containers_busy'; bill.gapDetail = { containerUids: bill.containerUids || [bill.containerUid] }; continue; }
      let chosenUid = null, planned = null, bestRank = 99;
      for (const uid of candidates) {
        const probe = uid === bill.containerUid ? bill : { ...bill, containerUid: uid };
        const p = this._planBill(probe);
        let rank = 0;
        if (p.blocked === 'raw_materials_needed') rank = Object.keys(p.rawNeeds || {}).every((it) => this._allSources().some((s) => s.itemId === it)) ? 1 : 3;
        else if (p.blocked) rank = 2;
        if (rank < bestRank) { bestRank = rank; chosenUid = uid; planned = p; if (rank === 0) break; }
      }
      // Cross-container aggregation: if no single free chest can execute the
      // plan, try the summed live stock of all free candidates. On success the
      // first free candidate becomes the primary (output/deposit) chest and
      // every ingredient is withdrawn from whichever candidate chests hold it.
      let aggregateContainers = null;
      if (bestRank > 0 && candidates.length > 1) {
        const aggStock = {};
        for (const uid of candidates) { const st = this._chestStock(uid); for (const [it, q] of Object.entries(st)) aggStock[it] = (aggStock[it] || 0) + q; }
        const primary = candidates[0];
        const aggPlan = this._planBill({ ...bill, containerUid: primary }, aggStock);
        if (!aggPlan.blocked && !aggPlan.alreadyStocked && aggPlan.ops && aggPlan.ops.length) { planned = aggPlan; chosenUid = primary; bestRank = 0; aggregateContainers = candidates.slice(); }
      }
      if (chosenUid && chosenUid !== bill.containerUid) { bill.containerUid = chosenUid; this.room.agents.record('manager:bill_container', { manager: this.id, billId: bill.id, containerUid: chosenUid }); }
      bill.aggregate = !!aggregateContainers;
      let rawItems = null;
      if (planned.blocked === 'raw_materials_needed') {
        // Missing raw inputs can come from configured real sources as gather
        // subjobs. The bill job is created now against the projected incoming
        // stock but depends on those gather jobs, so it cannot run until the
        // materials have physically arrived in its chest.
        rawItems = planned.rawNeeds;
        if (!this._coverBillRawNeeds(bill, rawItems)) { bill.status = 'blocked'; bill.gap = 'raw_materials_needed'; bill.gapDetail = rawItems; continue; }
        const stock = this._chestStock(bill.containerUid), incoming = this._inflight();
        for (const [item] of Object.entries(rawItems)) stock[item] = (stock[item] || 0) + (incoming[bill.containerUid + '|' + item] || 0);
        planned = this._planBill(bill, stock);
      }
      if (planned.blocked) { bill.status = 'blocked'; bill.gap = planned.blocked; bill.gapDetail = planned.gaps || planned.rawNeeds || (planned.steps ? { steps: planned.steps } : null); continue; }
      if (planned.alreadyStocked) { bill.status = 'complete'; bill.completedAt = Date.now(); bill.gap = null; bill.gapDetail = null; this.stats.billsCompleted++; this.room.agents.record('manager:bill_done', { manager: this.id, billId: bill.id, itemId: bill.itemId, alreadyStocked: true }); continue; }
      // A real furnace can only run one burn plan at a time: bills needing
      // smelt/burn ops hold an exclusive `furnace_use` reservation for its
      // duration. A second bill (even from another chest) waits with an
      // explicit gap; craft-only bills are unaffected by a busy furnace.
      const needsFurnace = planned.ops.some((o) => o.kind === 'smelt' || o.kind === 'burn');
      if (needsFurnace && this.board.activeReservations().some((r) => r.kind === 'furnace_use' && r.key === bill.furnaceUid)) { bill.status = 'blocked'; bill.gap = 'furnace_busy'; bill.gapDetail = { furnaceUid: bill.furnaceUid }; continue; }
      const deps = rawItems ? this._activeJobs().filter((j) => j.type === 'gather_deliver' && j.params.containerUid === bill.containerUid && rawItems[j.params.itemId] > 0).map((j) => j.id) : [];
      const job = this.board.addJob({ type: 'craft_bill', label: 'Craft ' + bill.itemId + ' ×' + bill.count + ' in ' + bill.containerUid,
        priority: this.plan.priority, plan: this.id, deps, params: { billId: bill.id, containerUid: bill.containerUid, itemId: bill.itemId, recipeId: bill.recipeId, count: bill.count,
          furnaceUid: bill.furnaceUid || null, batches: planned.batches, ops: planned.ops, aggregateContainers: aggregateContainers || null } });
      if (!job) continue;
      const reservation = this.board.reserve({ jobId: job.id, kind: 'craft_container', key: bill.containerUid, quantity: 1, ttlMs: this.plan.ttlMs });
      if (!reservation) { this.board.cancel(job.id, 'container_busy'); continue; }
      if (needsFurnace) {
        const furnaceReservation = this.board.reserve({ jobId: job.id, kind: 'furnace_use', key: bill.furnaceUid, quantity: 1, ttlMs: this.plan.ttlMs });
        if (!furnaceReservation) { this.board.cancel(job.id, 'furnace_busy'); bill.status = 'blocked'; bill.gap = 'furnace_busy'; bill.gapDetail = null; continue; }
      }
      // Fine-grained chest slot reservation: keep enough free slots in the
      // primary chest for this bill's final output; deposits from other jobs
      // must leave those slots free (WorkerRunner._tickDeposit enforces it).
      const outSlots = this._billOutputSlots(bill.containerUid, bill.itemId, bill.count || 1);
      if (outSlots > 0) this.board.reserve({ jobId: job.id, kind: 'chest_slots', key: bill.containerUid, quantity: outSlots, ttlMs: this.plan.ttlMs });
      bill.status = 'queued'; bill.jobId = job.id; bill.gap = null; bill.gapDetail = null; bill.attempts++;
      this.stats.jobsCreated++; this.cycle++;
      this.room.agents.record('manager:bill_job_created', { manager: this.id, jobId: job.id, billId: bill.id, itemId: bill.itemId, batches: planned.batches, containerUid: bill.containerUid, deps });
    }
  }

  _createBuildJobs() {
    for (const order of this.buildOrders.values()) {
      if (order.status === 'complete') continue;
      if (this._activeJobs().some((j) => j.type === 'build_order' && j.params.buildId === order.id)) continue;
      if ((this.failures.get('build|' + order.id) || 0) >= this.plan.maxAttempts) { order.status = 'failed'; order.gap = order.gap || 'attempts_exhausted'; continue; }
      const job = this.board.addJob({ type: 'build_order', label: 'Build ' + order.id, priority: this.plan.priority, plan: this.id,
        params: { buildId: order.id, foundation: { ...order.foundation }, deploy: order.deploy.map((d) => ({ ...d })), containerUid: order.containerUid } });
      if (!job) continue;
      order.status = 'queued'; order.jobId = job.id; order.gap = null; order.attempts++;
      this.stats.jobsCreated++; this.cycle++;
      this.room.agents.record('manager:build_job_created', { manager: this.id, jobId: job.id, buildId: order.id });
    }
  }

  _monitor() {
    // Jobs waiting on dependencies (pending), a free worker (ready) or a
    // start (claimed) must keep their lease/reservations alive too; otherwise
    // a long gather dependency can outlive the TTL and strand a blocked bill.
    for (const j of this._activeJobs()) if (j.status !== 'running') this.board.renew(j.id, this.plan.ttlMs);
    for (const j of this._activeJobs().filter((j) => j.status === 'running')) {
      const task = this.room.botTask(j.assignee);
      if (!task || task.id !== j.runId) { this._jobFailed(j, 'worker_task_lost', task); continue; }
      if (task.status === 'running' || task.status === 'interrupted') {
        this.board.renew(j.id, this.plan.ttlMs);
        this.board.progress(j.id, { stepIndex: task.stepIndex, stepCount: task.stepCount, stepType: task.stepType, current: task.current, total: task.total, status: task.status });
        continue;
      }
      if (task.status === 'done') {
        const deposited = task.result && task.result.lastResult ? task.result.lastResult.count || 0 : 0;
        this.board.complete(j.id, { itemId: j.params.itemId, deposited, runId: task.id, cycles: task.cyclesCompleted });
        this.stats.jobsCompleted++;
        if (j.type === 'craft_bill') {
          const bill = this.bills.get(j.params.billId);
          if (bill) { bill.status = 'complete'; bill.completedAt = Date.now(); bill.gap = null; bill.gapDetail = null; this.stats.billsCompleted++; }
          this.room.agents.record('manager:bill_done', { manager: this.id, jobId: j.id, billId: j.params.billId, workerId: j.assignee, itemId: j.params.itemId, deposited });
        }
        if (j.type === 'build_order') {
          const order = this.buildOrders.get(j.params.buildId);
          if (order) { order.status = 'complete'; order.completedAt = Date.now(); order.gap = null; order.resultUid = task.result && task.result.lastResult ? task.result.lastResult.uid || null : null; this.stats.buildsCompleted++; }
          this.room.agents.record('manager:build_done', { manager: this.id, jobId: j.id, buildId: j.params.buildId, workerId: j.assignee, resultUid: order ? order.resultUid : null });
        }
        this.room.agents.record('manager:job_done', { manager: this.id, jobId: j.id, workerId: j.assignee, itemId: j.params.itemId });
      } else this._jobFailed(j, task.reason || task.status, task);
    }
  }
  _jobFailed(j, reason, task) {
    this.board.fail(j.id, reason, task ? { runId: task.id } : null);
    const key = j.type === 'craft_bill' ? 'bill|' + j.params.billId : (j.type === 'build_order' ? 'build|' + j.params.buildId : this._failKey(j.params.treeIndex !== undefined ? 'tree:' + j.params.treeIndex : j.params.resourceId, j.params.itemId));
    this.failures.set(key, (this.failures.get(key) || 0) + 1); this.stats.jobsFailed++;
    if (j.type === 'build_order') {
      const order = this.buildOrders.get(j.params.buildId);
      if (order && order.status !== 'complete') { order.status = 'open'; order.jobId = null; order.gap = reason || 'job_failed'; }
    }
    if (j.type === 'craft_bill') {
      const bill = this.bills.get(j.params.billId);
      // Reopen for a fresh live-stock plan: the next tick will either retry
      // (if its ingredients are available again) or report the real gap.
      if (bill && bill.status !== 'complete') { bill.status = 'open'; bill.jobId = null; bill.gap = reason || 'job_failed'; bill.gapDetail = null; }
    }
    this.room.agents.record('manager:job_failed', { manager: this.id, jobId: j.id, workerId: j.assignee, reason });
  }
  _dispatch() {
    for (const worker of this.plan.workers) {
      const rec = this.runtime.get(worker); if (!rec || rec.player.alive === false || !(rec.player.health > 0)) continue;
      if (this.runtime.worker.isActive(worker) || this.runtime.actions.isBusy(worker)) continue;
      const job = this.board.claimNext(worker, { types: ['gather_deliver', 'craft_bill', 'build_order'], plan: this.id, ttlMs: this.plan.ttlMs });
      if (!job) continue;
      if (job.type === 'build_order') {
        const steps = [];
        if (countInventory(rec, 'build_plan') < 1) {
          if (!job.params.containerUid) { this._jobFailed(job, 'missing_build_plan', null); continue; }
          steps.push({ type: 'withdraw', containerUid: job.params.containerUid, itemId: 'build_plan', count: 1, label: 'Take build plan' });
        }
        const f = job.params.foundation;
        // Shared Slice B material costs: a build order takes the real piece
        // materials from the same supply chest before the physical build step.
        let missingMaterials = null;
        for (const [itemId, need] of Object.entries(pieces.buildCost(f.type, 'wood') || {})) {
          const take = Math.max(0, need - countInventory(rec, itemId));
          if (take <= 0) continue;
          if (!job.params.containerUid) { missingMaterials = itemId; break; }
          steps.push({ type: 'withdraw', containerUid: job.params.containerUid, itemId, count: take, label: 'Take ' + take + ' ' + itemId });
        }
        if (missingMaterials) { this._jobFailed(job, 'missing_materials:' + missingMaterials, null); continue; }
        steps.push({ type: 'build', piece: f.type, x: f.x, z: f.z, yaw: f.yaw, label: 'Build ' + f.type });
        const hostStep = steps.length - 1;
        let missingItem = null;
        for (const d of job.params.deploy) {
          if (countInventory(rec, d.type) < 1) {
            if (!job.params.containerUid) { missingItem = d.type; break; }
            steps.push({ type: 'withdraw', containerUid: job.params.containerUid, itemId: d.type, count: 1, label: 'Take ' + d.type });
          }
          steps.push({ type: 'place', kind: d.type, hostStep, x: d.x, z: d.z, yaw: d.yaw, label: 'Place ' + d.type });
        }
        if (missingItem) { this._jobFailed(job, 'item_not_in_inventory', null); continue; }
        const started = this.room.botRunScript(worker, { name: this.plan.name + ' · ' + job.id, speed: this.plan.speed, steps });
        if (!started.ok) { this._jobFailed(job, started.reason || 'worker_start_failed', null); continue; }
        if (this.board.start(job.id, worker, started.runId)) this.room.agents.record('manager:job_started', { manager: this.id, jobId: job.id, workerId: worker, runId: started.runId });
        else this.room.botCancelTask(worker, 'job_start_race');
        continue;
      }
      if (job.type === 'craft_bill') {
        const chest = this.room.world.deployables.get(job.params.containerUid);
        if (!chest || (chest.type !== 'chest' && chest.type !== 'small_chest')) { this._jobFailed(job, 'unknown_container', null); continue; }
        // One real script per bill, in ProductionPlanner's bottom-up order:
        // craft ops take their ingredients from the chest, run the timed craft
        // action once per batch and store their output; smelt ops take ore and
        // fuel wood, run the real furnace until its burn ends, then unload the
        // real product + charcoal coproduct and store them; burn ops run the
        // furnace purely to make the charcoal a later craft needs.
        const steps = [];
        const containerUid = job.params.containerUid, furnaceUid = job.params.furnaceUid;
        // Aggregate mode withdraws each ingredient from whichever candidate
        // chest holds it (authored order, tracked against a per-script stock
        // snapshot); single-container mode behaves exactly as before.
        const aggList = Array.isArray(job.params.aggregateContainers) && job.params.aggregateContainers.length ? job.params.aggregateContainers : [containerUid];
        const avail = {}; for (const uid of aggList) avail[uid] = { ...this._chestStock(uid) };
        const takeFrom = (itemId, count) => {
          let left = count;
          for (const uid of aggList) {
            if (left <= 0) break;
            const have = (avail[uid] && avail[uid][itemId]) || 0; if (have <= 0) continue;
            const take = Math.min(have, left); avail[uid][itemId] -= take; left -= take;
            steps.push({ type: 'withdraw', containerUid: uid, itemId, count: take, label: 'Take ' + take + ' ' + itemId });
          }
          if (left > 0) steps.push({ type: 'withdraw', containerUid, itemId, count: left, label: 'Take ' + left + ' ' + itemId });
        };
        let abortReason = null;
        for (const op of job.params.ops) {
          if (op.kind === 'smelt') {
            // Real dual-slot loading: every ore load names its physical slot.
            // With both slots usable the batch is split across slot 0 and 1 so
            // the whole furnace is used (one stack per slot, up to 200 ore).
            const kiln = furnaceUid ? this.room.world.deployables.get(furnaceUid) : null;
            if (!kiln || kiln.type !== 'furnace') { abortReason = 'unknown_furnace'; break; }
            const orePlan = furnace.planFurnaceOreLoads(kiln.state, op.input, op.count);
            if (!orePlan.ok) { abortReason = orePlan.reason === 'no_space' ? 'furnace_ore_capacity' : (orePlan.reason || 'furnace_load_plan'); break; }
            takeFrom(op.input, op.count);
            takeFrom('wood', op.fuelWood);
            steps.push({ type: 'loadFurnace', furnaceUid, itemId: 'wood', count: op.fuelWood, label: 'Fuel furnace' });
            for (const load of orePlan.loads) {
              steps.push({ type: 'loadFurnace', furnaceUid, itemId: op.input, count: load.count, slot: load.slot, label: 'Load ' + load.count + ' ' + op.input + ' (ore slot ' + (load.slot + 1) + ')' });
            }
            steps.push({ type: 'operateFurnace', furnaceUid, on: true, label: 'Light furnace' });
            steps.push({ type: 'waitFurnace', furnaceUid, itemId: op.output, count: op.count, timeoutMs: Math.max(30000, Math.ceil(op.burnSeconds * 1000) + 30000), label: 'Wait for ' + op.output });
            steps.push({ type: 'unloadFurnace', furnaceUid, label: 'Unload furnace' });
            steps.push({ type: 'deposit', containerUid, itemId: op.output, label: 'Store ' + op.output });
            if (op.charcoalProduced > 0) steps.push({ type: 'deposit', containerUid, itemId: 'charcoal', label: 'Store charcoal' });
          } else if (op.kind === 'burn') {
            takeFrom('wood', op.wood);
            steps.push({ type: 'loadFurnace', furnaceUid, itemId: 'wood', count: op.wood, label: 'Fuel furnace' });
            steps.push({ type: 'operateFurnace', furnaceUid, on: true, label: 'Light furnace' });
            steps.push({ type: 'waitFurnace', furnaceUid, itemId: 'charcoal', count: op.count, timeoutMs: Math.max(30000, Math.ceil(op.burnSeconds * 1000) + 30000), label: 'Wait for charcoal' });
            steps.push({ type: 'unloadFurnace', furnaceUid, label: 'Unload furnace' });
            steps.push({ type: 'deposit', containerUid, itemId: 'charcoal', label: 'Store charcoal' });
          } else {
            for (const [itemId, count] of Object.entries(op.cost)) takeFrom(itemId, count);
            for (let b = 0; b < op.batches; b++) steps.push({ type: 'action', action: 'craft', params: { recipeId: op.recipeId }, label: 'Craft ' + op.output });
            steps.push({ type: 'deposit', containerUid, itemId: op.output, count: op.outputCount, label: 'Store ' + op.output });
          }
        }
        if (abortReason) { this._jobFailed(job, abortReason, null); continue; }
        const started = this.room.botRunScript(worker, { name: this.plan.name + ' · ' + job.id, speed: this.plan.speed, steps });
        if (!started.ok) { this._jobFailed(job, started.reason || 'worker_start_failed', null); continue; }
        if (this.board.start(job.id, worker, started.runId)) this.room.agents.record('manager:job_started', { manager: this.id, jobId: job.id, workerId: worker, runId: started.runId });
        else this.room.botCancelTask(worker, 'job_start_race');
        continue;
      }
      const isTree = job.params.treeIndex !== undefined;
      const state = isTree ? this.runtime.worldView.treeState(job.params.treeIndex) : this.runtime.worldView.resourceState(job.params.resourceId);
      if (!state || !state.alive) { this._jobFailed(job, 'target_gone', null); continue; }
      // Ordinary starter bots own Rock + crafted Stone tools, while the
      // campaign showcase grants metal axe/pickaxe. Pick the best real tool this
      // worker actually carries instead of assuming a sandbox loadout.
      const woodTool = countInventory(rec, 'stone_axe') > 0 ? 'stone_axe' : (countInventory(rec, 'axe') > 0 ? 'axe' : 'rock');
      const nodeTool = countInventory(rec, 'stone_pickaxe') > 0 ? 'stone_pickaxe' : (countInventory(rec, 'pickaxe') > 0 ? 'pickaxe' : 'rock');
      const steps = isTree
        ? [{ type: 'equip', tool: woodTool, label: 'Take ' + woodTool }, { type: 'chopTree', treeIndex: job.params.treeIndex, hits: job.params.hits, label: 'Chop ' + job.params.itemId + ' for ' + job.id }]
        : [{ type: 'equip', tool: nodeTool, label: 'Take ' + nodeTool }, { type: 'gather', resourceId: job.params.resourceId, hits: job.params.hits, label: 'Harvest ' + job.params.itemId + ' for ' + job.id }];
      const stand = this.plan.returnStands[worker] || this.plan.returnStand;
      if (stand) steps.push({ type: 'goto', point: [stand.x, 0, stand.z], label: 'Return to yard' });
      steps.push({ type: 'deposit', containerUid: job.params.containerUid, itemId: job.params.itemId, label: 'Store ' + job.params.itemId + ' for ' + job.id });
      const started = this.room.botRunScript(worker, { name: this.plan.name + ' · ' + job.id, speed: this.plan.speed, steps });
      if (!started.ok) { this._jobFailed(job, started.reason || 'worker_start_failed', null); continue; }
      if (this.board.start(job.id, worker, started.runId)) this.room.agents.record('manager:job_started', { manager: this.id, jobId: job.id, workerId: worker, runId: started.runId });
      else this.room.botCancelTask(worker, 'job_start_race');
    }
  }
  tick() {
    if (!this.running) return;
    if (this.passive) { this.board.refresh(); return; }
    this.board.refresh(); this._monitor();
    const snap = this.stock(), active = this._activeJobs();
    const billsDone = [...this.bills.values()].every((b) => b.status === 'complete');
    const buildsDone = [...this.buildOrders.values()].every((b) => b.status === 'complete');
    if (!this.complete && active.length === 0 && billsDone && buildsDone && Object.values(snap).every((s) => s.have >= s.want)) {
      this.complete = true; this.completedAt = Date.now(); this.stats.complete++; this.stats.stockRemoved = Math.max(0, this.stats.stockRemoved);
      this.room.agents.record('manager:complete', { manager: this.id, plan: this.id });
    } else if (this.complete && (Object.values(snap).some((s) => s.have < s.want) || [...this.bills.values()].some((b) => b.status !== 'complete') || [...this.buildOrders.values()].some((b) => b.status !== 'complete'))) {
      this.complete = false; this.completedAt = null; this.stats.stockRemoved++;
      this.room.agents.record('manager:replan', { manager: this.id, reason: 'stock_removed', stock: snap });
    }
    this._createJobs(); this._createBillJobs(); this._createBuildJobs(); this._dispatch();
  }
  cancel(reason = 'cancelled') {
    this.running = false;
    for (const j of this._activeJobs()) {
      if (j.status === 'running' && j.assignee) this.room.botCancelTask(j.assignee, 'manager:' + reason);
      this.board.cancel(j.id, reason);
    }
    for (const bill of this.bills.values()) if (bill.status === 'queued') { bill.status = 'open'; bill.jobId = null; bill.gap = 'cancelled'; }
    for (const order of this.buildOrders.values()) if (order.status === 'queued') { order.status = 'open'; order.jobId = null; order.gap = 'cancelled'; }
  }
  snapshot() { return JSON.parse(JSON.stringify({ id: this.id, name: this.plan.name, running: this.running, complete: this.complete, startedAt: this.startedAt, completedAt: this.completedAt,
    plan: this.plan, bills: [...this.bills.values()], buildOrders: [...this.buildOrders.values()], stock: this.stock(), jobs: this.board.list().filter((j) => j.planId === this.id), activeJobs: this._activeJobs().map((j) => j.id), stats: this.stats, failures: Object.fromEntries(this.failures) })); }
}
module.exports = { BaseManager, stockAt, storageCount };
