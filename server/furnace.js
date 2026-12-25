'use strict';
// Deterministic server-side clay furnace state normalization and smelting simulation.
const { FURNACE_WOOD_CAPACITY, FURNACE_WOOD_PER_SECOND, FURNACE_CHARCOAL_PER_WOOD, FURNACE_SIM_STEP, FURNACE_ORE_KINDS, FURNACE_OUTPUT_KINDS, FURNACE_RECIPES, MAX_STACK } = require('./config');
const { clampNum, normalizeStack } = require('./util');

function normalizeFurnaceState(input) {
  const s = input && typeof input === 'object' ? input : {};
  const oreIn = Array.isArray(s.ore) ? s.ore : [];
  const outIn = Array.isArray(s.output) ? s.output : [];
  const prog = s.smeltProgress && typeof s.smeltProgress === 'object' ? s.smeltProgress : {};
  const prod = s.produced && typeof s.produced === 'object' ? s.produced : {};
  const out = {
    on: !!s.on,
    fuel: { id: 'wood', count: clampNum(s.fuel && s.fuel.count, 0, FURNACE_WOOD_CAPACITY, 0) },
    ore: [normalizeStack(oreIn[0], FURNACE_ORE_KINDS), normalizeStack(oreIn[1], FURNACE_ORE_KINDS)],
    output: [
      normalizeStack(outIn[0], FURNACE_OUTPUT_KINDS), normalizeStack(outIn[1], FURNACE_OUTPUT_KINDS),
      normalizeStack(outIn[2], FURNACE_OUTPUT_KINDS),
    ],
    burnedWood: clampNum(s.burnedWood, 0, 1e9, 0), burnTime: clampNum(s.burnTime, 0, 1e9, 0),
    charcoalProgress: clampNum(s.charcoalProgress, 0, 10, 0),
    smeltProgress: Object.fromEntries(FURNACE_ORE_KINDS.map((k) => [k, clampNum(prog[k], 0, 100, 0)])),
    produced: Object.fromEntries(FURNACE_OUTPUT_KINDS.map((k) => [k, Math.floor(clampNum(prod[k], 0, 1e9, 0))])),
    blocked: !!s.blocked, stopReason: typeof s.stopReason === 'string' ? s.stopReason.slice(0, 32) : null,
  };
  if (out.fuel.count <= 0) out.on = false;
  return out;
}
function cloneFurnaceState(s) {
  return {
    on: s.on, fuel: { ...s.fuel }, ore: s.ore.map((v) => v ? { ...v } : null),
    output: s.output.map((v) => v ? { ...v } : null),
    burnedWood: s.burnedWood, burnTime: s.burnTime, charcoalProgress: s.charcoalProgress,
    smeltProgress: { ...s.smeltProgress }, produced: { ...s.produced },
    blocked: s.blocked, stopReason: s.stopReason,
  };
}

function furnaceOreCount(f, id) {
  let n = 0;
  for (const s of f.ore) if (s && s.id === id) n += s.count;
  return n;
}
function furnaceOutputFree(f, id) {
  let n = 0;
  for (const s of f.output) {
    if (!s) n += MAX_STACK;
    else if (s.id === id) n += Math.max(0, MAX_STACK - s.count);
  }
  return n;
}
function furnaceOutputCanAccept(f, id, amount = 1) { return furnaceOutputFree(f, id) >= amount; }
function addFurnaceOutput(f, id, amount) {
  let left = amount;
  for (const s of f.output) {
    if (left <= 0) break;
    if (s && s.id === id && s.count < MAX_STACK) {
      const a = Math.min(left, MAX_STACK - s.count); s.count += a; left -= a;
    }
  }
  for (let i = 0; i < f.output.length && left > 0; i++) {
    if (f.output[i]) continue;
    const a = Math.min(left, MAX_STACK); f.output[i] = { id, count: a }; left -= a;
  }
  return left;
}
function takeFurnaceOre(f, id) {
  for (let i = 0; i < f.ore.length; i++) {
    const s = f.ore[i];
    if (s && s.id === id && s.count > 0) { s.count--; if (s.count <= 0) f.ore[i] = null; return true; }
  }
  return false;
}
// ---- dual-slot ore loading -------------------------------------------------
// The furnace has TWO independent ore slots and the simulation smelts every
// ore kind present in either slot (furnaceOreCount sums both; takeFurnaceOre
// drains slot 0 then slot 1). A single loadFurnace step without an explicit
// slot only ever touches slot 0, so bots used to fill half the furnace. These
// pure helpers turn one desired ore load into explicit slot-0 / slot-1
// assignments against the real furnace state:
//  - a slot holding a DIFFERENT ore is unavailable (never silently mix kinds);
//  - a slot already holding the SAME ore is topped up first;
//  - when both slots can take this ore and the load has >= 2 items it is split
//    as evenly as possible so BOTH slots are physically used (100 -> 50 + 50,
//    200 -> 100 + 100); an odd load puts the extra item in slot 0;
//  - a single item uses whichever slot can hold it.
// Smelting the same kind from both slots is identical to one slot (the ore
// count is summed and progress is per kind), and two different kinds sharing
// the furnace still accrue the same total burn seconds, so dual loading is
// never slower than single-slot loading.
function furnaceOreSlotCaps(f, itemId) {
  const ore = f && Array.isArray(f.ore) ? f.ore : [];
  return [0, 1].map((i) => {
    const s = ore[i];
    if (s && s.id !== itemId) return 0;
    return Math.max(0, MAX_STACK - (s ? Math.max(0, Math.floor(Number(s.count) || 0)) : 0));
  });
}
function furnaceOreLoadCapacity(f, itemId) {
  const caps = furnaceOreSlotCaps(f, itemId);
  return caps[0] + caps[1];
}
function planFurnaceOreLoads(f, itemId, countRaw) {
  const count = Math.floor(Number(countRaw));
  if (!FURNACE_ORE_KINDS.includes(itemId)) return { ok: false, reason: 'bad_furnace_item', loads: [], capacity: 0 };
  if (!Number.isSafeInteger(count) || count <= 0) return { ok: false, reason: 'bad_count', loads: [], capacity: 0 };
  const [cap0, cap1] = furnaceOreSlotCaps(f, itemId);
  const capacity = cap0 + cap1;
  if (count > capacity) return { ok: false, reason: 'no_space', loads: [], capacity };
  let a = 0, b = 0;
  if (cap0 > 0 && cap1 > 0 && count >= 2) {
    a = Math.min(cap0, Math.max(1, Math.ceil(count / 2)));
    // If the remainder cannot fit in slot 1, shift the overflow back to slot 0.
    if (count - a > cap1) a = Math.min(cap0, count - cap1);
    b = count - a;
  } else if (cap0 >= count) a = count;
  else if (cap1 >= count) b = count;
  else { a = Math.min(cap0, count); b = count - a; }
  const loads = [];
  if (a > 0) loads.push({ slot: 0, itemId, count: a });
  if (b > 0) loads.push({ slot: 1, itemId, count: b });
  return { ok: true, loads, capacity };
}
function furnaceSecondsOfFuel(f) { return Math.max(0, f.fuel.count) / FURNACE_WOOD_PER_SECOND; }

// Mirrors main.js simulateFurnace exactly so smelting continues while every
// player is away and every client receives the same fractional progress.
function simulateFurnace(f, seconds) {
  if (!(seconds > 0) || !f.on || f.fuel.count <= 0) return f;
  let remaining = Math.min(seconds, furnaceSecondsOfFuel(f));
  f.blocked = false;
  while (remaining > 1e-10 && f.on && f.fuel.count > 1e-9) {
    const h = Math.min(remaining, FURNACE_SIM_STEP);
    if (!furnaceOutputCanAccept(f, 'charcoal', 1)) { f.blocked = true; f.stopReason = 'output full'; break; }
    const active = FURNACE_ORE_KINDS.filter((id) =>
      furnaceOreCount(f, id) > 0 && furnaceOutputCanAccept(f, FURNACE_RECIPES[id].output, 1));
    const burn = Math.min(f.fuel.count, FURNACE_WOOD_PER_SECOND * h);
    const t = burn / FURNACE_WOOD_PER_SECOND;
    f.fuel.count -= burn;
    if (f.fuel.count < 1e-8) f.fuel.count = 0;
    f.burnedWood += burn; f.burnTime += t;
    f.charcoalProgress += burn * FURNACE_CHARCOAL_PER_WOOD;
    const wholeChar = Math.floor(f.charcoalProgress + 1e-7);
    if (wholeChar > 0) {
      if (!furnaceOutputCanAccept(f, 'charcoal', wholeChar)) {
        f.fuel.count += burn; f.burnedWood -= burn; f.burnTime -= t;
        f.charcoalProgress -= burn * FURNACE_CHARCOAL_PER_WOOD;
        f.blocked = true; f.stopReason = 'output full'; break;
      }
      f.charcoalProgress -= wholeChar; addFurnaceOutput(f, 'charcoal', wholeChar); f.produced.charcoal += wholeChar;
    }
    if (active.length) {
      const share = t / active.length;
      for (const id of active) {
        const recipe = FURNACE_RECIPES[id];
        f.smeltProgress[id] += share;
        while (f.smeltProgress[id] >= recipe.burnSecondsPerItem - 1e-7 && furnaceOreCount(f, id) > 0) {
          if (!furnaceOutputCanAccept(f, recipe.output, 1)) break;
          f.smeltProgress[id] -= recipe.burnSecondsPerItem;
          takeFurnaceOre(f, id); addFurnaceOutput(f, recipe.output, 1); f.produced[recipe.output]++;
        }
      }
    }
    remaining -= t;
    if (f.fuel.count <= 0) { f.fuel.count = 0; f.on = false; f.stopReason = 'out of wood'; break; }
  }
  if (Math.abs(f.fuel.count) < 1e-7) f.fuel.count = 0;
  if (Math.abs(f.charcoalProgress) < 1e-7) f.charcoalProgress = 0;
  for (const id of FURNACE_ORE_KINDS) if (Math.abs(f.smeltProgress[id]) < 1e-9) f.smeltProgress[id] = 0;
  return f;
}

module.exports = { normalizeFurnaceState, cloneFurnaceState, furnaceOreCount, furnaceOutputFree, furnaceOutputCanAccept, addFurnaceOutput, takeFurnaceOre, furnaceOreSlotCaps, furnaceOreLoadCapacity, planFurnaceOreLoads, furnaceSecondsOfFuel, simulateFurnace };
