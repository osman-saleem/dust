'use strict';
// Owner feedback item 14 deterministic, serverless unit probe.
//
// The production transfer/split/drag functions are extracted verbatim from
// client/stages/09-viewmodel-dragdrop.js, 13-deployables.js and
// 14-death-backpack.js (brace-balanced function bodies; no copies or parallel
// implementations) and executed in a Node vm with a tiny DOM/state stub.
// This covers the exact merge/overflow arithmetic, middle-click half splits
// (inventory, chest, furnace fuel/ore/output, backpack, incl. burning-furnace
// publish-at-start and panel-close restore), both shift-click directions and
// the drag ghost's initial click coordinates.
//
// Real mouse/keyboard/DOM events plus the authoritative room/client round trip
// are covered by dbg/owner_feedback_inventory_browser.js on an isolated
// alternate-port server. Run: node dbg/owner_feedback_inventory_unit.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

// ---- extract a top-level `function NAME(...) { ... }` body by brace matching ----
function extractFunction(src, name) {
  const m = new RegExp('(^|\\n)function\\s+' + name + '\\s*\\(').exec(src);
  if (!m) throw new Error('unit probe: missing function ' + name);
  const start = m.index + m[1].length;
  const open = src.indexOf('{', m.index + m[0].length - 1);
  if (open < 0) throw new Error('unit probe: no body for ' + name);
  let depth = 0, state = 'code';
  for (let k = open; k < src.length; k++) {
    const ch = src[k], nxt = src[k + 1];
    if (state === 'code') {
      if (ch === '/' && nxt === '/') { state = 'line'; k++; }
      else if (ch === '/' && nxt === '*') { state = 'block'; k++; }
      else if (ch === "'") state = 'single';
      else if (ch === '"') state = 'double';
      else if (ch === '`') state = 'template';
      else if (ch === '{') depth++;
      else if (ch === '}') { depth--; if (depth === 0) return src.slice(start, k + 1); }
    } else if (state === 'line') { if (ch === '\n') state = 'code'; }
    else if (state === 'block') { if (ch === '*' && nxt === '/') { state = 'code'; k++; } }
    else if (state === 'single') { if (ch === '\\') k++; else if (ch === "'") state = 'code'; }
    else if (state === 'double') { if (ch === '\\') k++; else if (ch === '"') state = 'code'; }
    else if (state === 'template') { if (ch === '\\') k++; else if (ch === '`') state = 'code'; }
  }
  throw new Error('unit probe: unclosed function ' + name);
}

const src09 = read('client/stages/09-viewmodel-dragdrop.js');
const src13 = read('client/stages/13-deployables.js');
const src14 = read('client/stages/14-death-backpack.js');
const sets = [
  [src09, ['stackMaxFor', 'addStackToSlotList', 'addItemAndSyncHeld', 'syncHeldAfterTransfer',
    'dragSourceStack', 'setDragSourceStack', 'renderTransferUIs', 'publishDragSource',
    'positionDragGhost', 'showDragGhost', 'beginSplitDrag', 'restoreSplitCarry', 'beginStackDrag',
    'startDrag', 'handleInventorySlotMouseDown', 'autoTransferInventorySlot',
    'dropInventoryOnInventorySlot', 'endDragVisuals']],
  [src13, ['isChestKind', 'isFurnaceOre', 'furnaceSlotAccepts', 'startFurnaceDrag',
    'withdrawFurnaceStack', 'depositInventoryStackToFurnace', 'depositInventorySlotToFurnace',
    'autoTransferInventoryToFurnace', 'autoTransferFurnaceStackToInventory',
    'withdrawChestStack', 'depositInventorySlotToChest', 'moveChestStack',
    'autoTransferInventoryToChest', 'autoTransferChestStackToInventory']],
  [src14, ['withdrawBackpackToInventory', 'depositInventorySlotToBackpack',
    'autoTransferInventoryToBackpack', 'autoTransferBackpackStackToInventory']],
];
const extracted = [];
for (const [src, names] of sets) for (const name of names) extracted.push([name, extractFunction(src, name)]);

const icon = (id) => 'data:image/png;base64,' + id;
const ITEMS = {};
for (const id of ['wood', 'stone', 'metal_ore', 'sulfur_ore', 'high_quality_metal_ore', 'charcoal', 'metal', 'high_quality_metal', 'sulfur', 'rock', 'torch', 'arrow']) {
  ITEMS[id] = { stack: 1000, iconUrl: icon(id), name: id };
}

const makeEl = () => ({
  classList: {
    _set: new Set(),
    add(...xs) { for (const x of xs) this._set.add(x); },
    remove(...xs) { for (const x of xs) this._set.delete(x); },
    contains(x) { return this._set.has(x); },
  },
});
const sandbox = {
  console,
  ITEMS,
  inv: new Array(30).fill(null),
  HOTBAR_START: 24,
  selected: 0,
  invOpen: false,
  chestOpen: false, chestOpenRec: null,
  furnaceOpen: false, furnaceOpenRec: null,
  backpackOpen: false, backpackOpenRec: null,
  backpacks: [],
  DEPLOY: { placed: [] },
  FURNACE_ORE_KINDS: ['metal_ore', 'sulfur_ore', 'high_quality_metal_ore'],
  FURNACE_OUTPUT_KINDS: ['metal', 'high_quality_metal', 'sulfur', 'charcoal'],
  MAX_STACK: 1000,
  BACKPACK_SLOTS: 30,
  applyingRemote: false,
  drag: null,
  dragOverEl: null,
  slotEls: Array.from({ length: 30 }, makeEl),
  ghostEl: { style: {} },
  mouse: { x: 0, y: 0 },
  document: { querySelectorAll: () => [] },
  calls: { renderSlots: 0, renderChestUI: 0, renderFurnaceUI: 0, renderBackpackUI: 0, selectHotbar: [] },
  publishes: { furnace: [], chest: [], backpack: [] },
};
sandbox.MP = {
  online: true,
  publishFurnace(rec) { sandbox.publishes.furnace.push(rec); },
  publishChest(rec) { sandbox.publishes.chest.push(rec); },
  publishBackpackSet(uid, items) { sandbox.publishes.backpack.push([uid, items]); },
};

const ctx = vm.createContext(sandbox);
const preamble = `
function renderSlots() { calls.renderSlots++; }
function renderChestUI() { calls.renderChestUI++; renderSlots(); }
function renderFurnaceUI() { calls.renderFurnaceUI++; }
function renderBackpackUI() { calls.renderBackpackUI++; renderSlots(); }
function selectHotbar(i) { selected = i; calls.selectHotbar.push(i); renderSlots(); }
function containerAccessOk() { return true; }
function enforceOpenContainerAccess() { return false; }
function publishChestItems(rec) { if (!rec || !isChestKind(rec.type)) return; if (MP && !applyingRemote) MP.publishChest(rec); }
function publishBackpackItems(rec) { if (!rec) return; if (MP && MP.online) MP.publishBackpackSet(rec.uid, rec.items); }
function inventoryRoomFor(id, count) {
  const max = (ITEMS[id] && ITEMS[id].stack) || 1;
  let room = 0;
  for (const s of inv) room += s ? (s.id === id ? Math.max(0, max - s.count) : 0) : max;
  return count === undefined ? room : room >= count;
}
function addItem(id, count) {
  const max = ITEMS[id].stack || 1;
  for (let i = 0; i < inv.length && count > 0; i++) {
    const it = inv[i];
    if (it && it.id === id && it.count < max) {
      const add = Math.min(count, max - it.count);
      it.count += add; count -= add;
      if (count <= 0) { renderSlots(); return i; }
    }
  }
  while (count > 0) {
    let free = -1;
    for (let i = HOTBAR_START; i < inv.length; i++) if (inv[i] === null) { free = i; break; }
    if (free < 0) free = inv.indexOf(null);
    if (free < 0) return -1;
    const add = Math.min(count, max);
    inv[free] = { id, count: add }; count -= add;
    if (count <= 0) { renderSlots(); return free; }
  }
  return -1;
}
`;
vm.runInContext(preamble, ctx);
for (const [name, body] of extracted) vm.runInContext(body, ctx);
vm.runInContext('globalThis.__api = { ' + extracted.map(([n]) => n).join(', ') + ' };', ctx);
const api = ctx.__api;

// ---- host-side helpers mirroring what the real mouseup/click handlers do ----
const checks = [];
function check(name, cond, detail) {
  checks.push(!!cond);
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || detail === undefined ? '' : ' | ' + JSON.stringify(detail).slice(0, 1000)));
}
function clearGhost() { for (const k of Object.keys(sandbox.ghostEl.style)) delete sandbox.ghostEl.style[k]; }
function fresh() {
  sandbox.inv = new Array(30).fill(null);
  sandbox.selected = 0; sandbox.invOpen = false;
  sandbox.chestOpen = false; sandbox.chestOpenRec = null;
  sandbox.furnaceOpen = false; sandbox.furnaceOpenRec = null;
  sandbox.backpackOpen = false; sandbox.backpackOpenRec = null;
  sandbox.backpacks.length = 0;
  sandbox.DEPLOY.placed.length = 0;
  sandbox.drag = null; sandbox.dragOverEl = null;
  sandbox.ghostEl.style = {};
  sandbox.calls.renderSlots = 0; sandbox.calls.renderChestUI = 0; sandbox.calls.renderFurnaceUI = 0; sandbox.calls.renderBackpackUI = 0;
  sandbox.calls.selectHotbar.length = 0;
  sandbox.publishes.furnace.length = 0; sandbox.publishes.chest.length = 0; sandbox.publishes.backpack.length = 0;
  sandbox.applyingRemote = false; sandbox.MP.online = true;
  sandbox.mouse.x = 0; sandbox.mouse.y = 0;
}
const setInv = (entries = []) => { sandbox.inv = new Array(30).fill(null); for (const [i, id, count] of entries) sandbox.inv[i] = id ? { id, count } : null; };
const fillSlots = (slots, entries = []) => { const a = new Array(slots).fill(null); for (const [i, id, count] of entries) a[i] = id ? { id, count } : null; return a; };
function mkChest(entries = [], type = 'chest') {
  const slots = type === 'small_chest' ? 18 : 48;
  const rec = { uid: 'c1', type, items: fillSlots(slots, entries) };
  sandbox.chestOpen = true; sandbox.chestOpenRec = rec; sandbox.DEPLOY.placed.push(rec);
  return rec;
}
function mkFurnace(spec = {}) {
  const rec = { uid: 'f1', type: 'furnace', fuel: { id: 'wood', count: 0 }, ore: [null, null], output: [null, null, null], on: false };
  setF(rec, spec);
  sandbox.furnaceOpen = true; sandbox.furnaceOpenRec = rec; sandbox.DEPLOY.placed.push(rec);
  return rec;
}
function setF(rec, spec = {}) {
  rec.fuel = { id: 'wood', count: spec.fuel || 0 };
  rec.ore = [0, 1].map((i) => (spec.ore && spec.ore[i] ? { id: spec.ore[i][0], count: spec.ore[i][1] } : null));
  rec.output = [0, 1, 2].map((i) => (spec.output && spec.output[i] ? { id: spec.output[i][0], count: spec.output[i][1] } : null));
  rec.on = !!spec.on;
}
function mkBackpack(entries = []) {
  const rec = { uid: 'bp1', items: fillSlots(30, entries) };
  sandbox.backpacks.push(rec); sandbox.backpackOpen = true; sandbox.backpackOpenRec = rec;
  return rec;
}
const invTotal = (id, ids) => {
  let n = 0;
  for (const [i, id2, count] of (ids || sandbox.inv.map((s, i) => [i, s && s.id, s && s.count]))) if (id2 === id) n += count;
  return n;
};
const sum = (arr, id) => arr.reduce((n, s) => n + (s && s.id === id ? s.count : 0), 0);
const inv = () => sandbox.inv;
const E = (clientX, clientY) => ({ clientX, clientY, button: 0, shiftKey: false });

// Mouseup-equivalent for an inventory source dropped on another inventory slot.
function invDrop(srcSlot, j, split) {
  const el = makeEl();
  api.beginStackDrag({ slot: srcSlot }, el, E(100, 110), !!split);
  const src = sandbox.drag;
  api.endDragVisuals(true); sandbox.drag = null;
  api.dropInventoryOnInventorySlot(src.slot, j, src.split ? src.carried : null);
  if (src.split) api.restoreSplitCarry(src);
  return src;
}
// Begin a split drag from any descriptor and return the live drag object.
function beginSplit(srcDesc, e = E(70, 80)) {
  api.beginStackDrag(srcDesc, makeEl(), e, true);
  return sandbox.drag;
}

// ===================== (d) ghost appears at the click on mousedown =====================
fresh(); setInv([[0, 'wood', 7], [24, 'rock', 1]]);
api.showDragGhost('wood', { clientX: 350.5, clientY: 127.25 });
check('(d) showDragGhost positions the ghost at exact click coordinates and shows the item icon immediately (no mousemove)',
  sandbox.ghostEl.style.display === 'block' && sandbox.ghostEl.style.left === '350.5px' && sandbox.ghostEl.style.top === '127.25px' &&
  typeof sandbox.ghostEl.style.backgroundImage === 'string' && sandbox.ghostEl.style.backgroundImage.includes(ITEMS.wood.iconUrl),
  sandbox.ghostEl.style);
fresh(); setInv([[0, 'wood', 7]]); sandbox.mouse.x = 44; sandbox.mouse.y = 55;
api.showDragGhost('wood', null);
check('(d) showDragGhost falls back to current mouse coordinates when called without a click event', sandbox.ghostEl.style.left === '44px' && sandbox.ghostEl.style.top === '55px', sandbox.ghostEl.style);
{
  fresh(); setInv([[0, 'wood', 7]]);
  api.startDrag(0, { clientX: 11, clientY: 22 });
  const s1 = sandbox.ghostEl.style;
  const invOk = sandbox.drag && sandbox.drag.slot === 0 && s1.display === 'block' && s1.left === '11px' && s1.top === '22px';
  fresh(); const f = mkFurnace({ fuel: 7 }); api.startFurnaceDrag(f, 'fuel', 0, makeEl(), { clientX: 145, clientY: 162 }, false);
  const s2 = sandbox.ghostEl.style;
  const furOk = sandbox.drag && sandbox.drag.furnace === f && s2.display === 'block' && s2.left === '145px' && s2.top === '162px';
  fresh(); const c = mkChest([[0, 'wood', 7]]); api.beginStackDrag({ chest: c, slot: 0 }, makeEl(), { clientX: 46, clientY: 150 }, false);
  const s3 = sandbox.ghostEl.style;
  const chestOk = sandbox.drag && sandbox.drag.chest === c && s3.display === 'block' && s3.left === '46px' && s3.top === '150px';
  fresh(); const bp = mkBackpack([[0, 'wood', 7]]); api.beginStackDrag({ backpack: bp, slot: 0 }, makeEl(), { clientX: 45, clientY: 162 }, false);
  const s4 = sandbox.ghostEl.style;
  const bpOk = sandbox.drag && sandbox.drag.backpack === bp && s4.display === 'block' && s4.left === '45px' && s4.top === '162px';
  api.endDragVisuals(true);
  check('(d) every drag source (inventory, furnace, chest, backpack) paints the ghost at the click point on mousedown and hides it on endDragVisuals',
    invOk && furOk && chestOk && bpOk && sandbox.ghostEl.style.display === 'none', { invOk, furOk, chestOk, bpOk, ghost: sandbox.ghostEl.style });
}
// Middle-click down also shows the ghost at the click before any move.
fresh(); setInv([[0, 'wood', 7]]); sandbox.invOpen = true;
api.handleInventorySlotMouseDown(0, { clientX: 90, clientY: 100, button: 1, shiftKey: false });
check('(d) middle-click mousedown shows the split drag ghost at the click point before any mousemove',
  sandbox.drag && sandbox.drag.split && sandbox.ghostEl.style.display === 'block' && sandbox.ghostEl.style.left === '90px' && sandbox.ghostEl.style.top === '100px' && inv()[0].count === 3 && sandbox.drag.carried.count === 4,
  { ghost: sandbox.ghostEl.style, drag: sandbox.drag && { split: sandbox.drag.split, carried: sandbox.drag.carried }, inv0: inv()[0] });
api.endDragVisuals(true); sandbox.drag = null;

// ===================== (a) left-drag inventory merge / overflow / swap =====================
fresh(); setInv([[0, 'wood', 300], [1, 'wood', 500]]);
invDrop(0, 1, false);
check('(a) inventory drag: wood 300 onto wood 500 merges into 800 in the target and empties the source',
  inv()[0] === null && inv()[1].id === 'wood' && inv()[1].count === 800 && invTotal('wood') === 800, { inv0: inv()[0], inv1: inv()[1] });

fresh(); setInv([[0, 'wood', 400], [1, 'wood', 800]]);
invDrop(0, 1, false);
check('(a) inventory overflow: wood 400 onto wood 800 fills the target to 1000 and keeps the 200 leftover in the source (never swaps, total conserved)',
  inv()[1].id === 'wood' && inv()[1].count === 1000 && inv()[0].id === 'wood' && inv()[0].count === 200 && invTotal('wood') === 1200, { inv0: inv()[0], inv1: inv()[1] });

fresh(); setInv([[0, 'wood', 300], [1, 'wood', 1000]]);
invDrop(0, 1, false);
check('(a) full same-item target is a no-op: wood 300 onto wood 1000 leaves both stacks unchanged (no swap, no loss)',
  inv()[0].id === 'wood' && inv()[0].count === 300 && inv()[1].id === 'wood' && inv()[1].count === 1000, { inv0: inv()[0], inv1: inv()[1] });

fresh(); setInv([[0, 'stone', 5], [1, 'wood', 20]]);
invDrop(0, 1, false);
check('(a) different-item inventory drag still swaps (existing hotbar/upper swap behavior kept): stone 5 <-> wood 20',
  inv()[0].id === 'wood' && inv()[0].count === 20 && inv()[1].id === 'stone' && inv()[1].count === 5, { inv0: inv()[0], inv1: inv()[1] });

fresh(); setInv([[24, 'wood', 500], [0, 'wood', 300]]); sandbox.selected = 0;
invDrop(0, 24, false);
check('(a) merge into the selected hotbar stack re-selects/equips the same wood stack and leaves the leftover in the source',
  inv()[24].count === 800 && inv()[0] === null && sandbox.calls.selectHotbar.includes(0) && sandbox.selected === 0, { inv24: inv()[24], inv0: inv()[0], sel: sandbox.calls.selectHotbar });

// ===================== (b) inventory middle-click split =====================
fresh(); setInv([[0, 'wood', 7]]); sandbox.invOpen = true;
{
  const el = makeEl();
  api.beginStackDrag({ slot: 0 }, el, { clientX: 70, clientY: 80 }, true);
  const src = sandbox.drag;
  const mid = { inv0: { ...inv()[0] }, carried: { ...src.carried }, split: src.split, ghost: { ...sandbox.ghostEl.style } };
  api.endDragVisuals(true); sandbox.drag = null;
  api.dropInventoryOnInventorySlot(0, 1, src.carried);
  api.restoreSplitCarry(src);
  check('(b) inventory middle split (7 -> floor 3 kept, ceil 4 carried) into an empty slot; mid-drag source is 3, carried 4, ghost at click point; destination gets 4',
    mid.split && mid.inv0.id === 'wood' && mid.inv0.count === 3 && mid.carried.id === 'wood' && mid.carried.count === 4 && mid.ghost.display === 'block' && mid.ghost.left === '70px' && mid.ghost.top === '80px' &&
    inv()[0].id === 'wood' && inv()[0].count === 3 && inv()[1].id === 'wood' && inv()[1].count === 4 && invTotal('wood') === 7 && sandbox.ghostEl.style.display === 'none',
    { mid, after: [inv()[0], inv()[1]], ghost: sandbox.ghostEl.style });
}
fresh(); setInv([[0, 'stone', 8]]); invDrop(0, 1, true);
check('(b) inventory middle split (even 8 -> 4 + 4): source keeps 4, destination gets 4', inv()[0].count === 4 && inv()[1].count === 4 && invTotal('stone') === 8, [inv()[0], inv()[1]]);
fresh(); setInv([[0, 'wood', 7], [1, 'wood', 998]]); invDrop(0, 1, true);
check('(b) inventory split onto a nearly-full same-item stack: 2 fill the target to 1000, the other 2 return to the source (3+2=5), total conserved',
  inv()[0].id === 'wood' && inv()[0].count === 5 && inv()[1].id === 'wood' && inv()[1].count === 1000 && invTotal('wood') === 1005, [inv()[0], inv()[1]]);
fresh(); setInv([[0, 'stone', 7], [1, 'wood', 50]]); invDrop(0, 1, true);
check('(b) inventory split refused on a different occupied item: carried half returns to the source, both stacks unchanged (no swap)',
  inv()[0].id === 'stone' && inv()[0].count === 7 && inv()[1].id === 'wood' && inv()[1].count === 50, [inv()[0], inv()[1]]);
fresh(); setInv([[0, 'wood', 7]]); invDrop(0, 0, true);
check('(b) inventory split dropped back onto its own slot recombines the stack to 7', inv()[0].id === 'wood' && inv()[0].count === 7 && inv()[1] === null, inv()[0]);
fresh(); setInv([[0, 'stone', 7]]);
{
  const src = beginSplit({ slot: 0 });
  api.endDragVisuals(true); sandbox.drag = null;
  api.restoreSplitCarry(src); // no destination -> cancel outside
  check('(b) inventory split dropped outside cancels with no loss: stone 7 restored to its source slot', inv()[0].id === 'stone' && inv()[0].count === 7 && inv()[1] === null, [inv()[0], inv()[1]]);
}
fresh(); setInv([[0, 'stone', 1]]); invDrop(0, 1, true);
check('(b) single-item split: source empties (floor(1/2)=0), carried 1 lands in destination', inv()[0] === null && inv()[1].id === 'stone' && inv()[1].count === 1, [inv()[0], inv()[1]]);
fresh(); setInv([[0, 'stone', 1]]);
{
  const src = beginSplit({ slot: 0 });
  const mid = inv()[0] === null && src.carried.count === 1;
  api.endDragVisuals(true); sandbox.drag = null; api.restoreSplitCarry(src);
  check('(b) single-item split dropped outside restores exactly one item', mid && inv()[0].id === 'stone' && inv()[0].count === 1, [inv()[0]]);
}
fresh(); setInv([[24, 'torch', 1]]); sandbox.selected = 0;
{
  ctx.selectHotbar(0); sandbox.calls.selectHotbar.length = 0;
  const src = beginSplit({ slot: 24 });
  const midVm = inv()[24] === null && sandbox.calls.selectHotbar.includes(0);
  api.endDragVisuals(true); sandbox.drag = null;
  api.dropInventoryOnInventorySlot(24, 0, src.carried); api.restoreSplitCarry(src);
  check('(b) splitting the only item out of the selected hotbar slot re-equips on mousedown (viewmodel cleared) and moves the carried item once',
    midVm && inv()[24] === null && inv()[0].id === 'torch' && inv()[0].count === 1, { midVm, inv24: inv()[24], inv0: inv()[0] });
}
fresh(); setInv([[24, 'torch', 1]]); sandbox.selected = 0;
{
  ctx.selectHotbar(0);
  const src = beginSplit({ slot: 24 });
  sandbox.calls.selectHotbar.length = 0;
  api.endDragVisuals(true); sandbox.drag = null; api.restoreSplitCarry(src);
  check('(b) cancelling a selected-hotbar split outside restores the torch and re-selects the held hotbar slot', inv()[24].id === 'torch' && inv()[24].count === 1 && sandbox.calls.selectHotbar.includes(0), { inv24: inv()[24], sel: sandbox.calls.selectHotbar });
}

// ===================== (a/b/c) chest =====================
fresh(); let chest = mkChest([[0, 'wood', 800]]); setInv([[0, 'wood', 400]]);
api.depositInventorySlotToChest(0, 0);
check('(a) container merge: inventory wood 400 onto chest wood 800 fills the chest stack to 1000 and keeps 200 in the inventory',
  chest.items[0].id === 'wood' && chest.items[0].count === 1000 && inv()[0].id === 'wood' && inv()[0].count === 200 && sandbox.publishes.chest.length >= 1,
  { chest0: chest.items[0], inv0: inv()[0], publishes: sandbox.publishes.chest.length });

fresh(); chest = mkChest([[0, 'stone', 7]]); setInv([]);
{
  const src = beginSplit({ chest, slot: 0 });
  const mid = { chest0: { ...chest.items[0] }, carried: { ...src.carried } };
  api.endDragVisuals(true); sandbox.drag = null;
  api.withdrawChestStack(src, 5);
  api.restoreSplitCarry(src);
  check('(b) chest middle split to inventory: chest keeps floor(7/2)=3, carries ceil=4 to empty slot 5; mid-drag source is already 3, carried 4',
    mid.chest0.count === 3 && mid.carried.id === 'stone' && mid.carried.count === 4 && chest.items[0].id === 'stone' && chest.items[0].count === 3 && inv()[5].id === 'stone' && inv()[5].count === 4,
    { mid, chest0: chest.items[0], inv5: inv()[5] });
}
fresh(); chest = mkChest([[0, 'wood', 7]]); setInv([[5, 'wood', 998]]);
{
  const src = beginSplit({ chest, slot: 0 });
  api.endDragVisuals(true); sandbox.drag = null; api.withdrawChestStack(src, 5); api.restoreSplitCarry(src);
  check('(b) chest split overflow: 2 of 4 fill the inventory target to 1000, the other 2 return to the chest (3+2=5), total conserved',
    chest.items[0].count === 5 && inv()[5].id === 'wood' && inv()[5].count === 1000 && sandbox.publishes.chest.length >= 2, { chest0: chest.items[0], inv5: inv()[5], publishes: sandbox.publishes.chest.length });
}
fresh(); chest = mkChest([[0, 'stone', 7]]); setInv([[5, 'wood', 50]]);
{
  const src = beginSplit({ chest, slot: 0 });
  api.endDragVisuals(true); sandbox.drag = null; api.withdrawChestStack(src, 5); api.restoreSplitCarry(src);
  check('(b) chest split refused on a different occupied inventory item: carried half returns to chest, both stacks unchanged',
    chest.items[0].id === 'stone' && chest.items[0].count === 7 && inv()[5].id === 'wood' && inv()[5].count === 50, { chest0: chest.items[0], inv5: inv()[5] });
}
fresh(); chest = mkChest([[0, 'stone', 7]]); setInv([]);
{
  beginSplit({ chest, slot: 0 });
  api.endDragVisuals(); // panel-close/access-loss cancel path (no drop)
  const restored = chest.items[0] && chest.items[0].id === 'stone' && chest.items[0].count === 7;
  sandbox.drag = null;
  check('(b) closing the chest mid-split (endDragVisuals cancel path) returns the carried half to the chest and hides the ghost',
    restored && sandbox.ghostEl.style.display === 'none' && inv().every((s) => !s), { chest0: chest.items[0], ghost: sandbox.ghostEl.style });
}
fresh(); chest = mkChest([[0, 'wood', 7]], 'small_chest'); setInv([]);
{
  const src = beginSplit({ chest, slot: 0 });
  api.endDragVisuals(true); sandbox.drag = null;
  api.moveChestStack(chest, 0, 2, src.carried); api.restoreSplitCarry(src);
  check('(b) chest-to-chest middle split: wood 7 -> chest slot 0 keeps 3, slot 2 gets 4', chest.items[0].id === 'wood' && chest.items[0].count === 3 && chest.items[2].id === 'wood' && chest.items[2].count === 4, { s0: chest.items[0], s2: chest.items[2] });
}
fresh(); chest = mkChest([[0, 'wood', 7], [2, 'wood', 998]]); setInv([]);
{
  const src = beginSplit({ chest, slot: 0 });
  api.endDragVisuals(true); sandbox.drag = null; api.moveChestStack(chest, 0, 2, src.carried); api.restoreSplitCarry(src);
  check('(b) chest-to-chest split overflow: target fills to 1000, source keeps 3+2=5, total conserved', chest.items[0].count === 5 && chest.items[2].count === 1000, { s0: chest.items[0], s2: chest.items[2] });
}
fresh(); chest = mkChest([[0, 'stone', 7], [2, 'wood', 50]]); setInv([]);
{
  const src = beginSplit({ chest, slot: 0 });
  api.endDragVisuals(true); sandbox.drag = null; api.moveChestStack(chest, 0, 2, src.carried); api.restoreSplitCarry(src);
  check('(b) chest-to-chest split refused on different occupied slot: carried half returns to source, no swap',
    chest.items[0].id === 'stone' && chest.items[0].count === 7 && chest.items[2].id === 'wood' && chest.items[2].count === 50, { s0: chest.items[0], s2: chest.items[2] });
}
fresh(); chest = mkChest([], 'chest'); setInv([[5, 'stone', 7]]);
{
  const src = beginSplit({ slot: 5 });
  api.endDragVisuals(true); sandbox.drag = null;
  api.depositInventorySlotToChest(5, 4, src.carried); api.restoreSplitCarry(src);
  check('(b) inventory middle split into an empty chest slot: inventory keeps stone 3, chest gets 4', inv()[5].id === 'stone' && inv()[5].count === 3 && chest.items[4].id === 'stone' && chest.items[4].count === 4, { inv5: inv()[5], chest4: chest.items[4] });
}
fresh(); chest = mkChest([[4, 'wood', 998]], 'chest'); setInv([[5, 'wood', 7]]);
{
  const src = beginSplit({ slot: 5 });
  api.endDragVisuals(true); sandbox.drag = null;
  api.depositInventorySlotToChest(5, 4, src.carried); api.restoreSplitCarry(src);
  check('(b) inventory split into a nearly-full same-item chest slot: 2 fill it to 1000, the other 2 return to the inventory source (3+2=5), total conserved',
    chest.items[4].count === 1000 && inv()[5].id === 'wood' && inv()[5].count === 5 && sum(chest.items, 'wood') + invTotal('wood') === 1005, { chest4: chest.items[4], inv5: inv()[5] });
}
fresh(); chest = mkChest([[4, 'wood', 50]], 'chest'); setInv([[5, 'stone', 7]]);
{
  const src = beginSplit({ slot: 5 });
  api.endDragVisuals(true); sandbox.drag = null;
  api.depositInventorySlotToChest(5, 4, src.carried); api.restoreSplitCarry(src);
  check('(b) inventory split refused on a different occupied chest item: carried half restored to the inventory, both stacks unchanged',
    inv()[5].id === 'stone' && inv()[5].count === 7 && chest.items[4].id === 'wood' && chest.items[4].count === 50, { inv5: inv()[5], chest4: chest.items[4] });
}

// -------- chest shift-click both directions + small chest --------
fresh(); chest = mkChest([[0, 'wood', 600], [1, 'stone', 5], [2, 'wood', 300]]); setInv([[0, 'wood', 500], [1, 'wood', 900], [2, 'stone', 10]]);
api.handleInventorySlotMouseDown(0, { button: 0, shiftKey: true, clientX: 1, clientY: 1 });
const cs1 = { c: chest.items.slice(0, 4).map((s) => s && { ...s }), inv0: inv()[0], drag: sandbox.drag, ghost: { ...sandbox.ghostEl.style } };
api.handleInventorySlotMouseDown(1, { button: 0, shiftKey: true, clientX: 1, clientY: 1 });
const cs2 = { c: chest.items.slice(0, 4).map((s) => s && { ...s }), inv1: inv()[1] };
api.handleInventorySlotMouseDown(2, { button: 0, shiftKey: true, clientX: 1, clientY: 1 });
check('(c) shift-click inventory->chest fills matching stacks first then empty slots: 500 fills chest wood 600->1000 + 100 onto wood 300->400; 900 tops wood 400->1000 + 300 into empty slot 3; stone 10 -> stone 5->15; no drag started',
  cs1.c[0].count === 1000 && cs1.c[2].count === 400 && cs1.inv0 === null && cs1.drag === null && cs1.ghost.display !== 'block' &&
  cs2.c[2].count === 1000 && cs2.c[3].id === 'wood' && cs2.c[3].count === 300 && cs2.inv1 === null &&
  chest.items[1].id === 'stone' && chest.items[1].count === 15 && inv()[2] === null && sandbox.drag === null && sandbox.ghostEl.style.display !== 'block',
  { cs1, cs2, final: chest.items.slice(0, 4), inv2: inv()[2] });
fresh(); chest = mkChest([[0, 'wood', 1000], ...Array.from({ length: 47 }, (_, k) => [k + 1, 'stone', 1])]); setInv([[0, 'wood', 50]]);
api.autoTransferInventoryToChest(0);
check('(c) shift-click inventory->chest with every slot full leaves the stack untouched in the inventory', inv()[0].id === 'wood' && inv()[0].count === 50 && chest.items[0].count === 1000, { inv0: inv()[0], chest0: chest.items[0] });
fresh(); chest = mkChest([[4, 'wood', 700], [5, 'stone', 3]]); setInv(Array.from({ length: 30 }, (_, k) => [k, 'stone', 1]).map(([i, id, c]) => (i === 9 ? [9, 'wood', 500] : i === 10 || i === 11 ? [i, null, 0] : [i, id, c])));
api.autoTransferChestStackToInventory(chest, 4);
const cit1 = { inv9: { ...inv()[9] }, inv10: inv()[10] && { ...inv()[10] }, chest4: chest.items[4] };
api.autoTransferChestStackToInventory(chest, 5);
check('(c) shift-click chest->inventory merges into matching inventory stacks first (wood 500->1000), puts the 200 remainder into the first empty upper slot 10, and clears chest slots; stone 3 merges into a matching stone stack',
  cit1.inv9.id === 'wood' && cit1.inv9.count === 1000 && cit1.inv10 && cit1.inv10.id === 'wood' && cit1.inv10.count === 200 && cit1.chest4 === null &&
  chest.items[5] === null && inv()[0].id === 'stone' && inv()[0].count === 4, { cit1, chest5: chest.items[5], inv0: inv()[0] });
// small chest (18 slots) both ways.
fresh(); chest = mkChest([[0, 'wood', 500], [1, 'stone', 2]], 'small_chest'); setInv([[0, 'wood', 300], [1, 'stone', 4]]);
api.autoTransferInventoryToChest(0); api.autoTransferInventoryToChest(1);
check('(c) small chest (18 slots) shift-click inventory->small chest merges matching stacks: wood 500->800, stone 2->6; sources empty',
  chest.items[0].id === 'wood' && chest.items[0].count === 800 && chest.items[1].id === 'stone' && chest.items[1].count === 6 && inv()[0] === null && inv()[1] === null,
  { c: chest.items.slice(0, 2), inv: inv().slice(0, 2) });
fresh(); chest = mkChest([[0, 'wood', 400]], 'small_chest'); setInv(Array.from({ length: 30 }, (_, k) => [k, 'stone', 1]).map(([i, id, c]) => (i === 0 ? [0, 'wood', 700] : i === 1 ? [1, null, 0] : [i, id, c])));
api.autoTransferChestStackToInventory(chest, 0);
check('(c) small chest shift-click -> inventory: wood 400 fills matching inventory wood 700->1000 and puts 100 into the first empty upper slot 1; chest clears',
  inv()[0].id === 'wood' && inv()[0].count === 1000 && inv()[1] && inv()[1].id === 'wood' && inv()[1].count === 100 && chest.items[0] === null,
  { inv0: inv()[0], inv1: inv()[1], chest0: chest.items[0] });

// ===================== (b/c) furnace =====================
fresh(); let f = mkFurnace({ fuel: 0, ore: [], output: [] }); setInv([[0, 'wood', 900], [1, 'metal_ore', 30]]);
api.depositInventorySlotToFurnace(0, { dataset: { furnaceSlot: 'fuel', index: '0' } });
api.depositInventorySlotToFurnace(1, { dataset: { furnaceSlot: 'ore', index: '0' } });
check('(a) furnace drag deposits: wood 900 -> fuel 900 and metal_ore 30 -> ore slot 0, both inventory sources empty',
  f.fuel.id === 'wood' && f.fuel.count === 900 && f.ore[0].id === 'metal_ore' && f.ore[0].count === 30 && f.ore[1] === null && inv()[0] === null && inv()[1] === null,
  { fuel: f.fuel, ore: f.ore, inv: inv().slice(0, 2) });

fresh(); f = mkFurnace({ fuel: 0, ore: [], output: [['charcoal', 5], null, null] });
setInv([[0, 'wood', 600], [1, 'metal_ore', 40], [2, 'sulfur_ore', 20], [3, 'stone', 5], [4, 'metal_ore', 30], [5, 'charcoal', 10], [6, 'wood', 500]]);
const fs1 = api.autoTransferInventoryToFurnace(0); const st1 = { fuel: { ...f.fuel }, inv0: inv()[0] };
const fs2 = api.autoTransferInventoryToFurnace(1); const st2 = { ore: f.ore.map((s) => s && { ...s }), inv1: inv()[1] };
const fs3 = api.autoTransferInventoryToFurnace(2); const st3 = { ore: f.ore.map((s) => s && { ...s }), inv2: inv()[2] };
const fs4 = api.autoTransferInventoryToFurnace(4); const st4 = { ore: f.ore.map((s) => s && { ...s }), inv4: inv()[4] };
const fs5 = api.autoTransferInventoryToFurnace(3); const st5 = { inv3: inv()[3] };
const fs6 = api.autoTransferInventoryToFurnace(5); const st6 = { inv5: inv()[5], output: f.output.map((s) => s && { ...s }) };
setF(f, { fuel: 900, ore: [['metal_ore', 70], ['sulfur_ore', 20]], output: [['charcoal', 5], null, null] });
const fs7 = api.autoTransferInventoryToFurnace(6);
check('(c) shift-click inventory->furnace: wood->fuel (600; then 500 tops 900->1000 leaving 400), ore->matching slot first (40->slot0, 30->slot0 70) then empty ore slot (sulfur 20->slot1), stone/charcoal refused, output never targeted',
  fs1 === 600 && st1.fuel.count === 600 && st1.inv0 === null &&
  fs2 === 40 && st2.ore[0].id === 'metal_ore' && st2.ore[0].count === 40 && st2.ore[1] === null && st2.inv1 === null &&
  fs3 === 20 && st3.ore[1].id === 'sulfur_ore' && st3.ore[1].count === 20 && st3.inv2 === null &&
  fs4 === 30 && st4.ore[0].count === 70 && st4.inv4 === null &&
  fs5 === 0 && st5.inv3.id === 'stone' && st5.inv3.count === 5 &&
  fs6 === 0 && st6.inv5.id === 'charcoal' && st6.inv5.count === 10 && st6.output[0].count === 5 &&
  fs7 === 100 && f.fuel.count === 1000 && inv()[6].id === 'wood' && inv()[6].count === 400 && f.ore[0].count === 70 && f.ore[1].id === 'sulfur_ore' && f.output[0].count === 5,
  { fs1, st1, fs2, st2, fs3, st3, fs4, st4, fs5, st5, fs6, st6, fs7, finalFuel: f.fuel, inv6: inv()[6] });
// Ore that overflows its matching stack continues into the empty second ore slot.
fresh(); f = mkFurnace({ fuel: 0, ore: [['metal_ore', 990]], output: [] }); setInv([[0, 'metal_ore', 40]]);
api.autoTransferInventoryToFurnace(0);
check('(c) shift-click ore overflow: metal_ore 40 fills matching ore slot 990->1000 and puts 30 into the empty second ore slot, output untouched',
  f.ore[0].count === 1000 && f.ore[1] && f.ore[1].id === 'metal_ore' && f.ore[1].count === 30 && inv()[0] === null && f.output.every((s) => !s), { ore: f.ore, inv0: inv()[0] });
fresh(); f = mkFurnace({ fuel: 1000, ore: [['metal_ore', 1000], ['sulfur_ore', 1000]], output: [] }); setInv([[0, 'wood', 50], [1, 'metal_ore', 30]]);
api.autoTransferInventoryToFurnace(0); api.autoTransferInventoryToFurnace(1);
check('(c) shift-click inventory->furnace into full fuel/full ore slots leaves inventory stacks untouched and never spills into output',
  inv()[0].id === 'wood' && inv()[0].count === 50 && inv()[1].id === 'metal_ore' && inv()[1].count === 30 && f.fuel.count === 1000 && f.ore[0].count === 1000 && f.ore[1].count === 1000 && f.output.every((s) => !s),
  { inv: inv().slice(0, 2), f: { fuel: f.fuel, ore: f.ore, output: f.output } });
// Furnace -> inventory shift-click (fuel, ore, output).
fresh(); f = mkFurnace({ fuel: 350, ore: [['metal_ore', 12]], output: [null, ['charcoal', 7], null] });
setInv(Array.from({ length: 30 }, (_, k) => [k, 'stone', 1]).map(([i, id, c]) => (i === 8 ? [8, 'wood', 700] : i === 9 || i === 10 ? [i, null, 0] : i === 11 ? [11, 'metal_ore', 5] : [i, id, c])));
api.autoTransferFurnaceStackToInventory(f, 'ore', 0); const fo1 = { inv11: { ...inv()[11] }, ore0: f.ore[0] };
api.autoTransferFurnaceStackToInventory(f, 'output', 1); const fo2 = { inv9: inv()[9] && { ...inv()[9] }, out1: f.output[1] };
api.autoTransferFurnaceStackToInventory(f, 'fuel', 0);
check('(c) shift-click furnace->inventory moves ore, output and fuel: metal_ore 12 merges 5->17, charcoal 7 fills empty upper slot 9, fuel 350 tops wood 700->1000 and puts 50 in slot 10, clearing the furnace',
  fo1.inv11.id === 'metal_ore' && fo1.inv11.count === 17 && fo1.ore0 === null && fo2.out1 === null && fo2.inv9.id === 'charcoal' && fo2.inv9.count === 7 &&
  f.fuel.count === 0 && inv()[8].id === 'wood' && inv()[8].count === 1000 && inv()[10].id === 'wood' && inv()[10].count === 50,
  { fo1, fo2, fuel: f.fuel, inv8: inv()[8], inv10: inv()[10] });

// -------- furnace middle splits --------
fresh(); f = mkFurnace({ fuel: 7, ore: [], output: [] }); setInv([]);
{
  const src = beginSplit({ furnace: f, kind: 'fuel', index: 0 });
  const mid = { fuel: { ...f.fuel }, carried: { ...src.carried } };
  api.endDragVisuals(true); sandbox.drag = null; api.withdrawFurnaceStack(src, 5); api.restoreSplitCarry(src);
  check('(b) furnace fuel middle split: firebox keeps floor(7/2)=3, drag carries 4 into the inventory; mid-drag source already 3 and carried 4',
    mid.fuel.count === 3 && mid.carried.id === 'wood' && mid.carried.count === 4 && f.fuel.count === 3 && inv()[5].id === 'wood' && inv()[5].count === 4,
    { mid, fuel: f.fuel, inv5: inv()[5] });
}
fresh(); f = mkFurnace({ fuel: 7, ore: [], output: [] }); setInv([[5, 'wood', 998]]);
{
  const src = beginSplit({ furnace: f, kind: 'fuel', index: 0 });
  api.endDragVisuals(true); sandbox.drag = null; api.withdrawFurnaceStack(src, 5); api.restoreSplitCarry(src);
  check('(b) furnace fuel split overflow: 2 of 4 fill the inventory target to 1000, the other 2 return to the firebox (3+2=5), total conserved',
    f.fuel.count === 5 && inv()[5].id === 'wood' && inv()[5].count === 1000 && sum([f.fuel], 'wood') + invTotal('wood') === 1005, { fuel: f.fuel, inv5: inv()[5] });
}
fresh(); f = mkFurnace({ fuel: 7, ore: [], output: [] }); setInv([]);
{
  const src = beginSplit({ furnace: f, kind: 'fuel', index: 0 });
  api.endDragVisuals(true); sandbox.drag = null; api.restoreSplitCarry(src);
  check('(b) furnace fuel split dropped outside cancels safely: firebox restored to 7 wood', f.fuel.count === 7 && inv().every((s) => !s), { fuel: f.fuel });
}
fresh(); f = mkFurnace({ fuel: 7, ore: [], output: [] }); setInv([[5, 'stone', 50]]);
{
  const src = beginSplit({ furnace: f, kind: 'fuel', index: 0 });
  api.endDragVisuals(true); sandbox.drag = null; api.withdrawFurnaceStack(src, 5); api.restoreSplitCarry(src);
  check('(b) furnace fuel split refused on a different occupied inventory item: carried wood returns to the firebox (7), stone untouched', f.fuel.count === 7 && inv()[5].id === 'stone' && inv()[5].count === 50, { fuel: f.fuel, inv5: inv()[5] });
}
// Burning furnace: split start publishes the reduced base immediately so 50 ms
// server ticks cannot overwrite it; cancelling re-publishes the restored stack.
fresh(); f = mkFurnace({ fuel: 7, ore: [], output: [] }); setInv([]);
{
  f.on = true;
  const src = beginSplit({ furnace: f, kind: 'fuel', index: 0 });
  const started = { splitPublished: src.splitPublished, publishes: sandbox.publishes.furnace.length, fuel: { ...f.fuel }, on: f.on };
  api.endDragVisuals(true); sandbox.drag = null; api.restoreSplitCarry(src);
  check('(b) burning-furnace split publishes its reduced base at mousedown (so authoritative ticks cannot resurrect the carried half) and re-publishes the restored 7 on cancel',
    started.splitPublished === true && started.publishes === 1 && started.fuel.count === 3 && started.on === true && f.fuel.count === 7 && f.on === true && sandbox.publishes.furnace.length >= 2,
    { started, final: { fuel: f.fuel, on: f.on, publishes: sandbox.publishes.furnace.length } });
}
fresh(); f = mkFurnace({ fuel: 1, ore: [], output: [] }); setInv([]);
{
  f.on = true;
  const src = beginSplit({ furnace: f, kind: 'fuel', index: 0 });
  const started = { splitPublished: src.splitPublished, fuel: { ...f.fuel }, on: f.on, carried: { ...src.carried } };
  api.endDragVisuals(true); sandbox.drag = null; api.restoreSplitCarry(src);
  check('(b) burning furnace with a single wood log: split empties/turns off the firebox, publishes that base, and cancelling restores 1 wood and the ON state',
    started.carried.count === 1 && started.fuel.count === 0 && started.on === false && started.splitPublished === true && f.fuel.count === 1 && f.on === true && sandbox.publishes.furnace.length >= 2,
    { started, final: { fuel: f.fuel, on: f.on, publishes: sandbox.publishes.furnace.length } });
}
fresh(); f = mkFurnace({ fuel: 0, ore: [['metal_ore', 9]], output: [['charcoal', 7], null, null] }); setInv([]);
{
  const src = beginSplit({ furnace: f, kind: 'ore', index: 0 });
  const midOre = { ...f.ore[0] };
  api.endDragVisuals(true); sandbox.drag = null; api.withdrawFurnaceStack(src, 5); api.restoreSplitCarry(src);
  const src2 = beginSplit({ furnace: f, kind: 'output', index: 0 });
  api.endDragVisuals(true); sandbox.drag = null; api.withdrawFurnaceStack(src2, 6); api.restoreSplitCarry(src2);
  check('(b) furnace ore and output middle splits: metal_ore 9 -> ore slot keeps 4 + inventory 5; charcoal 7 -> output slot keeps 3 + inventory 4',
    midOre.id === 'metal_ore' && midOre.count === 4 && f.ore[0].id === 'metal_ore' && f.ore[0].count === 4 && inv()[5].id === 'metal_ore' && inv()[5].count === 5 &&
    f.output[0].id === 'charcoal' && f.output[0].count === 3 && inv()[6].id === 'charcoal' && inv()[6].count === 4, { midOre, ore: f.ore[0], inv5: inv()[5], out: f.output[0], inv6: inv()[6] });
}
fresh(); f = mkFurnace({ fuel: 0, ore: [], output: [] }); setInv([[5, 'wood', 7], [6, 'metal_ore', 7]]);
{
  const src = beginSplit({ slot: 5 });
  api.endDragVisuals(true); sandbox.drag = null;
  api.depositInventorySlotToFurnace(5, { dataset: { furnaceSlot: 'fuel', index: '0' } }, src.carried); api.restoreSplitCarry(src);
  const src2 = beginSplit({ slot: 6 });
  api.endDragVisuals(true); sandbox.drag = null;
  api.depositInventorySlotToFurnace(6, { dataset: { furnaceSlot: 'ore', index: '0' } }, src2.carried); api.restoreSplitCarry(src2);
  check('(b) inventory middle split into furnace: wood 7 -> firebox gets 4 and inventory keeps 3; metal_ore 7 -> ore slot gets 4 and inventory keeps 3',
    f.fuel.count === 4 && inv()[5].id === 'wood' && inv()[5].count === 3 && f.ore[0].id === 'metal_ore' && f.ore[0].count === 4 && inv()[6].id === 'metal_ore' && inv()[6].count === 3,
    { fuel: f.fuel, inv5: inv()[5], ore: f.ore, inv6: inv()[6] });
}
fresh(); f = mkFurnace({ fuel: 998, ore: [], output: [] }); setInv([[5, 'wood', 7]]);
{
  const src = beginSplit({ slot: 5 });
  api.endDragVisuals(true); sandbox.drag = null;
  api.depositInventorySlotToFurnace(5, { dataset: { furnaceSlot: 'fuel', index: '0' } }, src.carried); api.restoreSplitCarry(src);
  check('(b) inventory split into a nearly-full firebox: 2 of the carried 4 fit (fuel 1000), the other 2 return to the inventory source (3+2=5), total conserved',
    f.fuel.count === 1000 && inv()[5].id === 'wood' && inv()[5].count === 5 && sum([f.fuel], 'wood') + invTotal('wood') === 1005, { fuel: f.fuel, inv5: inv()[5] });
}
fresh(); f = mkFurnace({ fuel: 0, ore: [], output: [] }); setInv([[5, 'stone', 7]]);
{
  const src = beginSplit({ slot: 5 });
  api.endDragVisuals(true); sandbox.drag = null;
  api.depositInventorySlotToFurnace(5, { dataset: { furnaceSlot: 'fuel', index: '0' } }, src.carried); api.restoreSplitCarry(src);
  check('(b) inventory split onto the furnace fuel slot refuses non-wood: carried stone returns to the inventory (7), firebox stays empty', inv()[5].id === 'stone' && inv()[5].count === 7 && f.fuel.count === 0, { inv5: inv()[5], fuel: f.fuel });
}

// ===================== (a/b/c) backpack =====================
fresh(); let bp = mkBackpack([[0, 'wood', 800]]); setInv([[0, 'wood', 400]]);
api.depositInventorySlotToBackpack(0, bp, 0);
check('(a) backpack merge: inventory wood 400 onto backpack wood 800 fills the backpack stack to 1000 and keeps 200 in the inventory',
  bp.items[0].id === 'wood' && bp.items[0].count === 1000 && inv()[0].id === 'wood' && inv()[0].count === 200 && sandbox.publishes.backpack.length >= 1,
  { bp0: bp.items[0], inv0: inv()[0], publishes: sandbox.publishes.backpack.length });
fresh(); bp = mkBackpack([[0, 'stone', 7]]); setInv([]);
{
  const src = beginSplit({ backpack: bp, slot: 0 });
  const mid = { bp0: { ...bp.items[0] }, carried: { ...src.carried } };
  api.endDragVisuals(true); sandbox.drag = null; api.withdrawBackpackToInventory(bp, 0, 5, src); api.restoreSplitCarry(src);
  check('(b) backpack middle split to inventory: backpack keeps floor(7/2)=3, carries 4 into empty slot 5; mid-drag source already 3', mid.bp0.count === 3 && mid.carried.count === 4 && bp.items[0].count === 3 && inv()[5].id === 'stone' && inv()[5].count === 4, { mid, bp0: bp.items[0], inv5: inv()[5] });
}
fresh(); bp = mkBackpack([[0, 'wood', 7]]); setInv([[5, 'wood', 998]]);
{
  const src = beginSplit({ backpack: bp, slot: 0 });
  api.endDragVisuals(true); sandbox.drag = null; api.withdrawBackpackToInventory(bp, 0, 5, src); api.restoreSplitCarry(src);
  check('(b) backpack split overflow: 2 of 4 fill the inventory target to 1000, the other 2 return to the backpack (3+2=5), total conserved',
    bp.items[0].count === 5 && inv()[5].id === 'wood' && inv()[5].count === 1000 && sum(bp.items, 'wood') + invTotal('wood') === 1005, { bp0: bp.items[0], inv5: inv()[5] });
}
fresh(); bp = mkBackpack([[0, 'stone', 7]]); setInv([[5, 'wood', 50]]);
{
  const src = beginSplit({ backpack: bp, slot: 0 });
  api.endDragVisuals(true); sandbox.drag = null; api.withdrawBackpackToInventory(bp, 0, 5, src); api.restoreSplitCarry(src);
  check('(b) backpack split refused on a different occupied inventory item: carried half returns to the backpack, both stacks unchanged', bp.items[0].id === 'stone' && bp.items[0].count === 7 && inv()[5].id === 'wood' && inv()[5].count === 50, { bp0: bp.items[0], inv5: inv()[5] });
}
fresh(); bp = mkBackpack([[0, 'stone', 7]]); setInv([]);
{
  beginSplit({ backpack: bp, slot: 0 });
  api.endDragVisuals(); // panel-close cancel
  const restored = bp.items[0] && bp.items[0].count === 7;
  sandbox.drag = null;
  check('(b) closing the backpack mid-split (endDragVisuals cancel path) returns the carried half to the backpack', restored && inv().every((s) => !s), { bp0: bp.items[0] });
}
fresh(); bp = mkBackpack([]); setInv([[5, 'stone', 7]]);
{
  const src = beginSplit({ slot: 5 });
  api.endDragVisuals(true); sandbox.drag = null; api.depositInventorySlotToBackpack(5, bp, 2, src.carried); api.restoreSplitCarry(src);
  check('(b) inventory middle split into an empty backpack slot: inventory keeps stone 3, backpack gets 4', inv()[5].id === 'stone' && inv()[5].count === 3 && bp.items[2].id === 'stone' && bp.items[2].count === 4, { inv5: inv()[5], bp2: bp.items[2] });
}
fresh(); bp = mkBackpack([[2, 'wood', 998]]); setInv([[5, 'wood', 7]]);
{
  const src = beginSplit({ slot: 5 });
  api.endDragVisuals(true); sandbox.drag = null; api.depositInventorySlotToBackpack(5, bp, 2, src.carried); api.restoreSplitCarry(src);
  check('(b) inventory split into a nearly-full same-item backpack slot: 2 fill it to 1000, the other 2 return to the inventory source (3+2=5), total conserved',
    bp.items[2].count === 1000 && inv()[5].id === 'wood' && inv()[5].count === 5 && sum(bp.items, 'wood') + invTotal('wood') === 1005, { bp2: bp.items[2], inv5: inv()[5] });
}
fresh(); bp = mkBackpack([[2, 'wood', 50]]); setInv([[5, 'stone', 7]]);
{
  const src = beginSplit({ slot: 5 });
  api.endDragVisuals(true); sandbox.drag = null; api.depositInventorySlotToBackpack(5, bp, 2, src.carried); api.restoreSplitCarry(src);
  check('(b) inventory split refused on a different occupied backpack item: carried half restored to inventory, both stacks unchanged', inv()[5].id === 'stone' && inv()[5].count === 7 && bp.items[2].id === 'wood' && bp.items[2].count === 50, { inv5: inv()[5], bp2: bp.items[2] });
}
// Backpack shift-click both directions.
fresh(); bp = mkBackpack([[0, 'wood', 500], [1, 'stone', 3]]); setInv([[0, 'wood', 700], [1, 'stone', 10]]);
api.autoTransferInventoryToBackpack(0); const bps1 = { bp: bp.items.slice(0, 3).map((s) => s && { ...s }), inv0: inv()[0] };
api.autoTransferInventoryToBackpack(1);
check('(c) backpack shift-click inventory->backpack: wood 700 fills matching wood 500->1000 and puts 200 in empty slot 2; stone 10 merges stone 3->13; sources empty',
  bps1.bp[0].count === 1000 && bps1.bp[2].id === 'wood' && bps1.bp[2].count === 200 && bps1.inv0 === null && bp.items[1].id === 'stone' && bp.items[1].count === 13 && inv()[1] === null,
  { bps1, bp: bp.items.slice(0, 3), inv1: inv()[1] });
fresh(); bp = mkBackpack([[0, 'wood', 1000], ...Array.from({ length: 29 }, (_, k) => [k + 1, 'stone', 1])]); setInv([[0, 'wood', 50]]);
api.autoTransferInventoryToBackpack(0);
check('(c) backpack shift-click inventory->backpack with all 30 slots full leaves the inventory stack untouched', inv()[0].id === 'wood' && inv()[0].count === 50 && bp.items[0].count === 1000, { inv0: inv()[0], bp0: bp.items[0] });
fresh(); bp = mkBackpack([[3, 'wood', 600], [4, 'stone', 5]]); setInv(Array.from({ length: 30 }, (_, k) => [k, 'stone', 1]).map(([i, id, c]) => (i === 0 ? [0, 'wood', 600] : i === 1 || i === 2 ? [i, null, 0] : [i, id, c])));
api.autoTransferBackpackStackToInventory(bp, 3); const bpo1 = { inv0: { ...inv()[0] }, inv1: inv()[1] && { ...inv()[1] }, bp3: bp.items[3] };
api.autoTransferBackpackStackToInventory(bp, 4);
check('(c) backpack shift-click -> inventory: wood 600 fills matching inventory wood 600->1000 and puts 200 in the first empty upper slot 1; stone 5 merges into a matching stone stack; backpack slots clear',
  bpo1.inv0.count === 1000 && bpo1.inv1 && bpo1.inv1.id === 'wood' && bpo1.inv1.count === 200 && bpo1.bp3 === null && bp.items[4] === null && inv()[3].id === 'stone' && inv()[3].count === 6,
  { bpo1, inv3: inv()[3], bp4: bp.items[4] });
// Shift-click on hotbar stacks keeps the selected slot for a non-selected stack,
// and moving the selected held stack into the container re-equips via selectHotbar.
fresh(); chest = mkChest([]); setInv([[24, 'rock', 1], [25, 'torch', 1], [0, 'stone', 1]]); sandbox.selected = 0;
api.handleInventorySlotMouseDown(25, { button: 0, shiftKey: true, clientX: 1, clientY: 1 });
const selAfterNonSelected = sandbox.selected;
api.handleInventorySlotMouseDown(24, { button: 0, shiftKey: true, clientX: 1, clientY: 1 });
check('(c) shift-clicking hotbar stacks does not change the selected slot for a non-selected stack; moving the selected held stack into the chest clears slot 24 and calls selectHotbar to clear the held model',
  selAfterNonSelected === 0 && sandbox.selected === 0 && inv()[24] === null && inv()[25] === null && chest.items[0].id === 'torch' && chest.items[1].id === 'rock' && sandbox.calls.selectHotbar.includes(0),
  { selAfterNonSelected, selected: sandbox.selected, inv24: inv()[24], inv25: inv()[25], chest: chest.items.slice(0, 2), selCalls: sandbox.calls.selectHotbar });
// Shift-click must not start a drag (ghost stays hidden, drag stays null).
check('(c) shift-click auto-transfer never starts a drag (no drag object and no visible ghost)', sandbox.drag === null && sandbox.ghostEl.style.display !== 'block', { drag: sandbox.drag, ghost: sandbox.ghostEl.style });

const passed = checks.filter(Boolean).length;
console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
process.exitCode = passed === checks.length ? 0 : 1;
