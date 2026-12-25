// Dust shared building-piece + tier manifest. Classic UMD script like
// shared/game-rules.js: in the browser it installs DustBuildingPieces on
// globalThis (and merges the same helpers into globalThis.DustRules); on the
// server require() returns the object. This is the ONE source of truth for the
// 11 structural piece ids, their cost multipliers, the four tiers and the C4
// threshold tables. Presentation (Three materials/builders) stays in the client.
(function installDustBuildingPieces(root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) {
    root.DustBuildingPieces = api;
    if (root.DustRules) Object.assign(root.DustRules, api);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function buildDustBuildingPieces() {
  'use strict';
  // Any piece without an explicit multiplier (unknown/future row) costs 0.5x.
  const DEFAULT_PIECE_MULTIPLIER = 0.5;
  const DEFAULT_TIER = 'wood';
  // Fixed order: radial wedges, upgrade ordering and serialized indices all
  // read this list. Never reorder — add at the end and bump tests/docs.
  const TIERS = Object.freeze([
    Object.freeze({ id: 'wood', name: 'Wood', baseCost: 200, resource: 'wood', c4Hits: 1, palette: 'wood' }),
    Object.freeze({ id: 'stone', name: 'Stone', baseCost: 300, resource: 'stone', c4Hits: 2, palette: 'stone' }),
    Object.freeze({ id: 'metal', name: 'Metal', baseCost: 200, resource: 'metal', c4Hits: 4, palette: 'metal' }),
    Object.freeze({ id: 'high_quality_metal', name: 'High Quality Metal', baseCost: 20, resource: 'high_quality_metal', c4Hits: 8, palette: 'hq' }),
  ]);
  // Canonical structural piece metadata. `shape`/`builder` is the canonical
  // tier-independent shape/collider/nav profile: the client and server switch
  // on these keys (the same value as `id`) and NEVER on the tier for physics.
  // `detailKey`/`lodKey` are derived by helpers below so every tier maps to a
  // distinct high-detail visual builder while all tiers share one far LOD key.
  // Wall-family heights come from shared constants so the Half Wall is exactly
  // half a wall everywhere (placement, colliders, nav, rendering, blueprints).
  const WALL_HEIGHT = 3;                   // wall height in metres
  const HALF_WALL_HEIGHT = WALL_HEIGHT / 2; // 1.5 m: Half Wall is just a wall at half height
  const PIECES = Object.freeze([
    Object.freeze({ id: 'foundation_sq', name: 'Square Foundation', desc: 'Every structure starts on a solid base.', multiplier: 1, shape: 'foundation_sq', builder: 'foundation_sq', lod: 'foundation_sq' }),
    Object.freeze({ id: 'foundation_tri', name: 'Triangle Foundation', desc: 'A wedge for angled corners.', multiplier: 0.5, shape: 'foundation_tri', builder: 'foundation_tri', lod: 'foundation_tri' }),
    Object.freeze({ id: 'wall', name: 'Wall', desc: 'Raises the walls of your build.', multiplier: 1, shape: 'wall', builder: 'wall', lod: 'wall' }),
    Object.freeze({ id: 'wall_window', name: 'Window Wall', desc: 'A wall that lets the light in.', multiplier: 0.5, shape: 'wall', builder: 'wall_window', lod: 'wall' }),
    Object.freeze({ id: 'wall_doorway', name: 'Doorway Wall', desc: 'Leaves a way through.', multiplier: 0.5, shape: 'wall', builder: 'wall_doorway', lod: 'wall' }),
    Object.freeze({ id: 'floor_sq', name: 'Square Floor', desc: 'Covers the ground beneath.', multiplier: 0.5, shape: 'floor_sq', builder: 'floor_sq', lod: 'floor_sq' }),
    Object.freeze({ id: 'floor_tri', name: 'Triangle Floor', desc: 'Fills odd corners of a floor.', multiplier: 0.25, shape: 'floor_tri', builder: 'floor_tri', lod: 'floor_tri' }),
    Object.freeze({ id: 'stairs', name: 'Stairs', desc: 'A straight flight between levels.', multiplier: 0.5, shape: 'stairs', builder: 'stairs', lod: 'stairs' }),
    Object.freeze({ id: 'l_stairs', name: 'L Stairs', desc: 'Turns a corner, climbing off a floor.', multiplier: 0.5, shape: 'l_stairs', builder: 'l_stairs', lod: 'l_stairs' }),
    Object.freeze({ id: 'u_stairs', name: 'U Stairs', desc: 'Doubles back, climbing off a floor.', multiplier: 0.5, shape: 'u_stairs', builder: 'u_stairs', lod: 'u_stairs' }),
    // Added at the END so radial wedges, upgrade ordering and serialized
    // indices of the original ten pieces never move. Wall-family piece with
    // the same 1x cost multiplier as a full wall, but only half as tall.
    Object.freeze({ id: 'half_wall', name: 'Half Wall', desc: 'A waist-high wall for rails and cover.', multiplier: 1, shape: 'wall', builder: 'half_wall', lod: 'half_wall', height: HALF_WALL_HEIGHT }),
  ]);
  const PIECE_BY_ID = Object.freeze(Object.fromEntries(PIECES.map((p) => [p.id, p])));
  const TIER_BY_ID = Object.freeze(Object.fromEntries(TIERS.map((t) => [t.id, t])));
  // Deployable doors stay non-tiered/non-upgradeable, but share one family
  // predicate so every door check (placement, locks, nav gates, C4) sees all 3.
  const DOOR_TYPES = Object.freeze(['door', 'metal_door', 'armored_door']);
  const DOOR_C4_HITS = Object.freeze({ door: 1, metal_door: 1, armored_door: 2 });
  // Every wall-family piece shares the wall placement/collider/nav profile and
  // the wall module width/thickness. The Half Wall is a wall at half height;
  // read the height through pieceHeight() (or the descriptor's base/top).
  const WALL_TYPES = Object.freeze(['wall', 'wall_window', 'wall_doorway', 'half_wall']);
  // Far visual level swap distance in metres (purely visual; tunable).
  const BUILD_LOD_DISTANCE = 40;

  // ---- foundation height / terrain rules (ONE source of truth) -------------
  // Shared verbatim by the browser placement code (client/stages/10) and the
  // authoritative server (server/agents/actions.js, server/room.js, base
  // generation). Values mirror the building module; never duplicate them.
  const FOUNDATION_STEP = WALL_HEIGHT / 2; // 1.5 m: one half-wall up/down step between snapped foundations
  const FOUNDATION_RISE = 0.3;             // free foundation top = local terrain max + this
  const FOUNDATION_SINK = 0.6;             // skirt depth below the lowest local ground
  const FOUNDATION_MAX_SLOPE = 0.9;        // steeper ground never takes a snapped/stepped foundation
  const FOUNDATION_MAX_ABOVE_GROUND = 1.5; // a snapped/stepped top higher than this above local terrain max is refused
  const FOUNDATION_LEVEL_EPS = 0.005;      // top/level equality tolerance
  const NEAR_FOUNDATION_RANGE = 1.5 * 3;   // 4.5 m: adjacency range for shared/stepped joins

  // Client terrainUnder() sample set: footprint vertices + centroid + edge
  // midpoints, with 0.5 m central-difference slope. This is the exact sample
  // set both the human placement preview and the server validate against.
  function foundationTerrainFit(poly, heightAt) {
    if (typeof heightAt !== 'function' || !Array.isArray(poly) || poly.length < 3) return { ok: false };
    const sample = (x, z) => Number(heightAt(x, z));
    let high = -Infinity, low = Infinity, slope = 0, cx = 0, cz = 0;
    for (const p of poly) { cx += p[0]; cz += p[1]; }
    cx /= poly.length; cz /= poly.length;
    const pts = poly.map((p) => [p[0], p[1]]); pts.push([cx, cz]);
    for (let k = 0; k < poly.length; k++) { const a = poly[k], b = poly[(k + 1) % poly.length]; pts.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]); }
    const e = 0.5;
    for (const [x, z] of pts) {
      const h = sample(x, z);
      if (!Number.isFinite(h)) return { ok: false };
      if (h > high) high = h; if (h < low) low = h;
      const gx = (sample(x + e, z) - sample(x - e, z)) / (2 * e);
      const gz = (sample(x, z + e) - sample(x, z - e)) / (2 * e);
      const s = Math.hypot(gx, gz);
      if (Number.isFinite(s) && s > slope) slope = s;
    }
    if (!Number.isFinite(high) || !Number.isFinite(low)) return { ok: false };
    return { ok: true, high, low, slope, nominal: high + FOUNDATION_RISE };
  }

  // Height checks for a SNAPPED (same-level or +-1.5 m stepped) foundation
  // top against its own footprint's terrain fit. The same predicate feeds the
  // client preview reason and the server foundationTopRule, so what the ghost
  // offers green is exactly what the room accepts.
  //   max above ground: top - local terrain max <= 1.5 m  (a pillar / floating
  //                     step is refused; a +1.5 step needs local ground high
  //                     enough to carry it)
  //   not buried:       top >= local terrain min (a -1.5 step fully below the
  //                     ground is refused outright)
  //   shared level:     local terrain max <= top - 0.02 (the slab may only
  //                     clip the ground on its uphill lip, never be buried;
  //                     a -1.5 down-step needs the local ground below it)
  //   slope:            local slope <= 0.9
  function foundationFitChecks(fit, top) {
    return {
      sharedLevel: fit.high <= top - 0.02 + 1e-9,
      slope: fit.slope <= FOUNDATION_MAX_SLOPE + 1e-9,
      maxAboveGround: top - fit.high <= FOUNDATION_MAX_ABOVE_GROUND + 1e-9,
      aboveLowest: top >= fit.low - 1e-6,
    };
  }
  // Human-readable rejection for a snapped/stepped placement, or '' when the
  // fit is legal. Order: floating first (preserves the long-standing "too far
  // off the ground" reason for a pillar), then burying, then slope.
  function foundationSnapReason(fit, top, step) {
    const s = Number(step) || 0;
    if (!fit || !fit.ok) return 'no terrain under this spot';
    if (top - fit.high > FOUNDATION_MAX_ABOVE_GROUND + 1e-9) {
      return s > 0 ? 'too far off the ground for this step' : 'too far off the ground';
    }
    if (top < fit.low - 1e-6) return 'fully under the terrain';
    if (fit.high > top - 0.02 + 1e-9) {
      if (s < 0) return 'buried in the terrain';
      return s > 0 ? 'ground rises above this stepped foundation' : 'ground rises above this foundation';
    }
    if (fit.slope > FOUNDATION_MAX_SLOPE + 1e-9) return 'ground is too steep';
    return '';
  }

  // Neighbour lookup for a requested foundation top: a same-level foundation
  // (`nearSame`) or one exactly one half-wall step above/below (`nearStep`)
  // within 1.5*BUILD_CELL (4.5 m). `builds` may be world build records
  // ({d:{x,z,top|maxY}, type, uid}) or client pieces ({d, type, id, maxY}).
  function foundationNeighbors(requested, x, z, builds) {
    let nearSame = null, nearStep = null, step = 0;
    for (const b of builds || []) {
      if (!b) continue;
      const d = b.d || b;
      const type = b.type || d.type;
      if (type !== 'foundation_sq' && type !== 'foundation_tri') continue;
      const bx = Number(d.x), bz = Number(d.z);
      const rawTop = d.top != null ? d.top : d.maxY != null ? d.maxY : b.maxY;
      const top = Number(rawTop);
      if (![bx, bz, top].every(Number.isFinite)) continue;
      if (Math.hypot(bx - x, bz - z) > NEAR_FOUNDATION_RANGE + 1e-9) continue;
      const uid = b.uid != null ? b.uid : (b.id != null ? b.id : null);
      const diff = requested - top;
      if (Math.abs(diff) <= FOUNDATION_LEVEL_EPS) { if (!nearSame) nearSame = { uid, top }; }
      else if (Math.abs(Math.abs(diff) - FOUNDATION_STEP) <= FOUNDATION_LEVEL_EPS) {
        if (!nearStep) { nearStep = { uid, top }; step = diff > 0 ? 1 : -1; }
      }
    }
    return { nearSame, nearStep, step };
  }

  // Player foundation top rule for a requested top:
  //  1. free placement: top == local terrain max + 0.3 -> legal anywhere;
  //  2. snapped same-level: beside an existing foundation within 4.5 m at the
  //     SAME top, legal when slope <= 0.9, top - localMax <= 1.5, top >= localMin
  //     and localMax <= top - 0.02;
  //  3. snapped stepped: beside an existing foundation within 4.5 m whose top is
  //     exactly one FOUNDATION_STEP (1.5 m) above or below the requested top,
  //     under the same checks (so a +1.5 step needs local ground high enough
  //     that top - localMax <= 1.5, and a -1.5 step needs its local ground below
  //     the stepped-down top and not fully above it).
  // Anything else is refused with the failing checks in `detail`.
  function foundationTopRule(poly, x, z, requested, heightAt, builds) {
    const request = Number(requested);
    const fit = foundationTerrainFit(poly, heightAt);
    if (!fit.ok) return { ok: false, reason: 'no_terrain_support', fit };
    if (!Number.isFinite(request)) return { ok: false, reason: 'bad_position', fit };
    const localNominal = fit.nominal;
    if (Math.abs(request - localNominal) <= FOUNDATION_LEVEL_EPS) {
      return { ok: true, mode: 'local', top: request, localNominal, fit, nearSame: null, nearStep: null, step: 0 };
    }
    const { nearSame, nearStep, step } = foundationNeighbors(request, x, z, builds);
    const baseChecks = foundationFitChecks(fit, request);
    if (nearSame) {
      const checks = { nearSame: true, nearStep: false, sharedLevel: baseChecks.sharedLevel, slope: baseChecks.slope, maxAboveGround: baseChecks.maxAboveGround, aboveLowest: baseChecks.aboveLowest };
      if (checks.sharedLevel && checks.slope && checks.maxAboveGround && checks.aboveLowest) {
        return { ok: true, mode: 'shared', top: request, localNominal, fit, nearSame: nearSame.uid, nearStep: null, step: 0, checks };
      }
    }
    if (nearStep) {
      const checks = { nearSame: false, nearStep: true, sharedLevel: baseChecks.sharedLevel, slope: baseChecks.slope, maxAboveGround: baseChecks.maxAboveGround, aboveLowest: baseChecks.aboveLowest };
      if (checks.sharedLevel && checks.slope && checks.maxAboveGround && checks.aboveLowest) {
        return { ok: true, mode: step > 0 ? 'step_up' : 'step_down', step, top: request, localNominal, fit, nearSame: null, nearStep: nearStep.uid, checks };
      }
    }
    const checks = { nearSame: !!nearSame, nearStep: !!nearStep, sharedLevel: baseChecks.sharedLevel, slope: baseChecks.slope, maxAboveGround: baseChecks.maxAboveGround, aboveLowest: baseChecks.aboveLowest };
    return { ok: false, reason: 'bad_ground_fit', fit, detail: {
      expected: localNominal, got: request, localHigh: fit.high, localLow: fit.low, localSlope: fit.slope,
      reliefAboveLocalMax: request - fit.high, maxAboveGround: FOUNDATION_MAX_ABOVE_GROUND, maxSlope: FOUNDATION_MAX_SLOPE,
      nearSame: nearSame ? nearSame.uid : null, nearStep: nearStep ? nearStep.uid : null, step, checks,
    } };
  }

  function pieceDef(pieceId) { return typeof pieceId === 'string' && Object.prototype.hasOwnProperty.call(PIECE_BY_ID, pieceId) ? PIECE_BY_ID[pieceId] : null; }
  function tierDef(tier) { return typeof tier === 'string' && Object.prototype.hasOwnProperty.call(TIER_BY_ID, tier) ? TIER_BY_ID[tier] : null; }
  function isStructuralPiece(pieceId) { return !!pieceDef(pieceId); }
  function isStructuralTier(tier) { return !!tierDef(tier); }
  // Missing/unknown tiers on old records are Wood, never a new tier.
  function normalizeTier(tier) { return isStructuralTier(tier) ? tier : DEFAULT_TIER; }
  function tierIndex(tier) { const t = tierDef(tier); return t ? TIERS.indexOf(t) : 0; }
  function tierById(tier) { return tierDef(tier); }
  // Explicit row multiplier, or the 0.5x default for any unspecified/future id.
  function pieceMultiplier(pieceId) { const p = pieceDef(pieceId); return p ? p.multiplier : DEFAULT_PIECE_MULTIPLIER; }
  function buildCostAmount(pieceId, tier) {
    const t = tierDef(tier);
    if (!t) return null;
    const amount = t.baseCost * pieceMultiplier(pieceId);
    if (!Number.isInteger(amount) || amount <= 0) throw new RangeError('Non-integer building cost for ' + pieceId + ' @ ' + tier + ': ' + amount);
    return amount;
  }
  // Raw-resource cost for a new placement or an upgrade TO `tier`. Always a
  // fresh plain object suitable for spreading into demand/consumption maps.
  function buildCost(pieceId, tier) {
    const t = tierDef(tier || DEFAULT_TIER);
    if (!t) return null;
    const amount = buildCostAmount(pieceId, tier || DEFAULT_TIER);
    return { [t.resource]: amount };
  }
  // An upgrade always costs the full destination-tier piece cost (no refund).
  function upgradeCost(pieceId, targetTier) { return buildCost(pieceId, targetTier); }
  function buildC4Hits(tier) { const t = tierDef(normalizeTier(tier)); return t ? t.c4Hits : 0; }
  function doorC4Hits(type) { return isDoorType(type) ? DOOR_C4_HITS[type] : 0; }
  function isDoorType(type) { return typeof type === 'string' && DOOR_TYPES.indexOf(type) >= 0; }
  function isWallType(type) { return typeof type === 'string' && WALL_TYPES.indexOf(type) >= 0; }
  // Height of one piece module: full wall family = WALL_HEIGHT, Half Wall =
  // HALF_WALL_HEIGHT. Non-wall pieces fall back to the wall module height.
  function pieceHeight(pieceId) {
    const p = pieceDef(pieceId);
    return p && p.height > 0 ? p.height : WALL_HEIGHT;
  }
  // Distinct high-detail builder key per piece x tier (40 keys), and one
  // shared far-LOD builder key per piece (11 keys, reused by all four tiers).
  function detailBuilderKey(pieceId, tier) {
    const t = normalizeTier(tier);
    if (!isStructuralPiece(pieceId)) return null;
    return pieceId + '|' + t;
  }
  function lodBuilderKey(pieceId) { return isStructuralPiece(pieceId) ? pieceId + '|lod' : null; }
  // Pure manifest consistency audit used by the unit probe and future-piece
  // checks: returns a list of human-readable problems (empty = valid).
  function validateManifest(extraPieces = []) {
    const errors = [];
    const all = PIECES.concat(Array.isArray(extraPieces) ? extraPieces : []);
    const seen = new Set();
    const detailKeys = new Set();
    for (const p of all) {
      if (!p || typeof p.id !== 'string' || !p.id) { errors.push('piece without id'); continue; }
      if (seen.has(p.id)) errors.push('duplicate piece id ' + p.id);
      seen.add(p.id);
      if (!(p.multiplier > 0)) errors.push(p.id + ' missing multiplier');
      if (!p.shape) errors.push(p.id + ' missing canonical shape/collision profile');
      if (!p.lod) errors.push(p.id + ' missing LOD builder key');
      if (p.height !== undefined && !(p.height > 0)) errors.push(p.id + ' invalid height');
      for (const t of TIERS) {
        const amount = t.baseCost * (p.multiplier || DEFAULT_PIECE_MULTIPLIER);
        if (!Number.isInteger(amount) || amount <= 0) errors.push(p.id + '@' + t.id + ' non-integer cost ' + amount);
        const dk = (p.id || '?') + '|' + t.id;
        if (detailKeys.has(dk)) errors.push('duplicate detail key ' + dk);
        detailKeys.add(dk);
      }
    }
    return errors;
  }

  return Object.freeze({
    DEFAULT_PIECE_MULTIPLIER, DEFAULT_TIER, TIERS, PIECES, PIECE_BY_ID, TIER_BY_ID,
    DOOR_TYPES, DOOR_C4_HITS, WALL_TYPES, BUILD_LOD_DISTANCE,
    WALL_HEIGHT, HALF_WALL_HEIGHT, FOUNDATION_STEP, FOUNDATION_RISE, FOUNDATION_SINK, FOUNDATION_MAX_SLOPE,
    FOUNDATION_MAX_ABOVE_GROUND, FOUNDATION_LEVEL_EPS, NEAR_FOUNDATION_RANGE,
    pieceDef, tierDef, tierById, isStructuralPiece, isStructuralTier, normalizeTier, tierIndex,
    pieceMultiplier, buildCostAmount, buildCost, upgradeCost, buildC4Hits,
    isDoorType, doorC4Hits, isWallType, pieceHeight, detailBuilderKey, lodBuilderKey, validateManifest,
    foundationTerrainFit, foundationFitChecks, foundationSnapReason, foundationNeighbors, foundationTopRule,
  });
});
