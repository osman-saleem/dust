'use strict';
// Shared browser-probe fixture: the pre-base-game starter kit.
//
// The base-game prerequisites handoff changed the starter inventory to EXACTLY
// one Rock + one Torch (hotbar slots 0/1 = inventory indices 24/25, Rock
// selected) for fresh joins and every death respawn, and reset legacy profiles
// once. Historical probes were written against the old 20-stack starter kit
// (axe/build_plan/bow/arrow/pickaxe/door on the hotbar; tools, guns, ammo,
// storage, deployables and five starter garments above), so they now opt back
// into that literal old kit as an EXPLICIT probe fixture through the ordinary
// client inventory + authoritative loadout-sync path. No production code treats
// this kit as a default any more; starter/death/respawn probes assert the new
// Rock+Torch kit directly.
//
// Usage from any dbg/*.js browser probe (run from the worktree root):
//
//   const { grantLegacyKit, LEGACY_KIT } = require('./probe_kit');
//   ...
//   await grantLegacyKit(page);            // exact old 20-stack kit, slot 0 selected
//   await grantLegacyKit(page, rows);      // custom rows: [[slot, id, count], ...]
//
// `LEGACY_KIT` is a frozen list of `[inventoryIndex, itemId, count]` rows.
// `grantLegacyKit(page, rows)` clears every inventory slot, writes the rows,
// repaints the DOM slots, selects hotbar slot 0 and pushes the loadout to the
// authoritative room profile with `multiplayer.syncLoadoutNow(true)`, then waits
// 150 ms so the server profile is current before the probe's first action.

const LEGACY_KIT = Object.freeze([
  // Upper inventory grid (indices 0..23): tools, guns, ammo, storage, clothes.
  Object.freeze([0, 'ladder', 5]),
  Object.freeze([1, 'furnace', 6]),
  Object.freeze([2, 'code_lock', 3]),
  Object.freeze([3, 'rifle', 1]),
  Object.freeze([4, 'uzi', 1]),
  Object.freeze([5, 'rifle_bullets', 128]),
  Object.freeze([6, '9mm_bullets', 128]),
  Object.freeze([7, 'chest', 3]),
  Object.freeze([8, 'small_chest', 3]),
  Object.freeze([9, 'field_shirt', 1]),
  Object.freeze([10, 'field_jacket', 1]),
  Object.freeze([11, 'cargo_trousers', 1]),
  Object.freeze([12, 'field_boots', 1]),
  Object.freeze([13, 'chest_rig', 1]),
  // Hotbar (indices 24..29): the six historical starter stacks, axe selected.
  Object.freeze([24, 'axe', 1]),
  Object.freeze([25, 'build_plan', 1]),
  Object.freeze([26, 'bow', 1]),
  Object.freeze([27, 'arrow', 40]),
  Object.freeze([28, 'pickaxe', 1]),
  Object.freeze([29, 'door', 3]),
]);

// The same historical kit without the five unequipped starter garments in
// upper slots 9..13. A few older probes (task60 C4 crafting, task68 /give)
// predate the wardrobe addition and expect addItem()/give to land in the first
// empty upper slot 9; they can opt into this variant explicitly.
const LEGACY_KIT_NO_CLOTHES = Object.freeze(LEGACY_KIT.filter((row) => row[0] < 9 || row[0] > 13));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function rowToTriple(row) {
  if (Array.isArray(row)) return [Number(row[0]), String(row[1]), Number(row[2])];
  return [Number(row.slot), String(row.id), Number(row.count)];
}

// Fill the live inventory with the explicit legacy kit (or custom `rows`),
// select hotbar 0 and sync the loadout to the room. Waits for `__island` to be
// ready (and for the socket to be online, so the initial welcome loadout sync
// cannot land after our fixture). Returns { ok, count, selected, vm, synced }.
async function grantLegacyKit(page, rows = LEGACY_KIT) {
  if (!page || typeof page.evaluate !== 'function') throw new Error('grantLegacyKit(page, rows?): a puppeteer page is required');
  const kit = (rows || []).map(rowToTriple).filter((r) => Number.isInteger(r[0]) && r[0] >= 0 && r[1] && Number.isFinite(r[2]) && r[2] > 0);
  await page.waitForFunction('window.__island && window.__island.inventory && Array.isArray(window.__island.inventory.slots)', { timeout: 60000 });
  // Browser probes normally run against their own room server. Wait for the
  // welcome handshake so `syncLoadoutNow(true)` actually reaches the room.
  await page.waitForFunction(() => { const m = window.__island.multiplayer; return !m || m.online === true; }, { timeout: 15000 }).catch(() => {});
  const res = await page.evaluate((tr) => {
    const isl = window.__island;
    const s = isl.inventory.slots;
    for (let i = 0; i < s.length; i++) s[i] = null;
    for (const [slot, id, count] of tr) {
      if (slot < s.length) s[slot] = { id, count };
    }
    if (typeof renderSlots === 'function') renderSlots();
    isl.inventory.selectHotbar(0);
    let synced = false;
    try {
      synced = !!(isl.multiplayer && typeof isl.multiplayer.syncLoadoutNow === 'function' && isl.multiplayer.syncLoadoutNow(true));
    } catch (e) { synced = false; }
    return { ok: true, count: s.filter(Boolean).length, selected: isl.inventory.selected, vm: isl.vm, synced };
  }, kit);
  await sleep(150);
  return res;
}

module.exports = { LEGACY_KIT, LEGACY_KIT_NO_CLOTHES, grantLegacyKit };
