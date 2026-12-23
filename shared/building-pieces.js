// Dust shared building-piece + tier manifest. Classic UMD script like
// shared/game-rules.js: in the browser it installs DustBuildingPieces on
// globalThis (and merges the same helpers into globalThis.DustRules); on the
// server require() returns the object. This is the ONE source of truth for the
// 10 structural piece ids, their cost multipliers, the four tiers and the C4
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
  ]);
  const PIECE_BY_ID = Object.freeze(Object.fromEntries(PIECES.map((p) => [p.id, p])));
  const TIER_BY_ID = Object.freeze(Object.fromEntries(TIERS.map((t) => [t.id, t])));
  // Deployable doors stay non-tiered/non-upgradeable, but share one family
  // predicate so every door check (placement, locks, nav gates, C4) sees all 3.
  const DOOR_TYPES = Object.freeze(['door', 'metal_door', 'armored_door']);
  const DOOR_C4_HITS = Object.freeze({ door: 1, metal_door: 1, armored_door: 2 });
  // Far visual level swap distance in metres (purely visual; tunable).
  const BUILD_LOD_DISTANCE = 40;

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
  // Distinct high-detail builder key per piece x tier (40 keys), and one
  // shared far-LOD builder key per piece (10 keys, reused by all four tiers).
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
    DOOR_TYPES, DOOR_C4_HITS, BUILD_LOD_DISTANCE,
    pieceDef, tierDef, tierById, isStructuralPiece, isStructuralTier, normalizeTier, tierIndex,
    pieceMultiplier, buildCostAmount, buildCost, upgradeCost, buildC4Hits,
    isDoorType, doorC4Hits, detailBuilderKey, lodBuilderKey, validateManifest,
  });
});
