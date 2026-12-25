'use strict';
// Independent deterministic probe for stepped foundations (owner items 7 + 8).
// Written by the independent "building-test" author (task-12); it only exercises
// public/shared rules and the real Room/command/blueprint APIs, never patches
// source. Run from the repository root:
//   node dbg/stepped_foundations_unit.js
//
// Sections:
//  A. shared foundation rules (shared/building-pieces.js): FOUNDATION_STEP =
//     WALL_HEIGHT/2 = 1.5 m, terrain fit sampling, fit checks, snap reasons,
//     neighbour range (4.5 m) and every foundationTopRule mode / legality.
//  B. authoritative human build:add through the real Room with an injected
//     heightAt (enableWorldView): local foundation, shared-level join, +1.5
//     step up, -1.5 step down, and forged/illegal descriptors refused with
//     build:rejected bad_ground_fit and no materials consumed.
//  C. client wiring (static assertions only): the placement/aim stages consume
//     the shared constants/rule, expose three levels per edge socket and
//     choose them with the documented gaze thresholds. The real Edge probe
//     dbg/stepped_foundations_browser.js proves the live camera/ghost.
//  D. stepped base generation: planSteppedBlueprint / resolveSteppedLevel /
//     construction.resolveBlueprintLevel / fitBlueprintToSite /
//     validateBlueprint / materializeBlueprint / worldGeometry on a synthetic
//     slope, plus the real /basegen command on a synthetic hill.
const fs = require('fs');
const path = require('path');
const P = require('../shared/building-pieces');
const blueprints = require('../server/base-blueprints');
const { foundationPoly } = require('../server/agents/actions');
const { Room } = require('../server/room');
const { TerrainNavigator } = require('../server/agents/terrain-navigation');
const construction = require('../server/agents/construction');
const terrain = require('../shared/terrain-height');
const commands = require('../server/commands');

let fails = 0, total = 0;
function check(name, ok, detail) {
  total++; if (!ok) fails++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 1600); } catch (e) { return String(detail); } })()));
}
const near = (a, b, eps = 1e-6) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= eps;
const clone = (v) => JSON.parse(JSON.stringify(v));
const sq = (x, z, yaw = 0, type = 'foundation_sq') => foundationPoly(type, x, z, yaw);
const fitAt = (x, z, h, type = 'foundation_sq', yaw = 0) => P.foundationTerrainFit(sq(x, z, yaw, type), h);

// ---- synthetic height samplers used by section A ---------------------------
const flat = (v) => () => v;
const upRamp = (x, z) => (x <= 1.5 ? 5.0 : 5.0 + 0.35 * Math.min(x - 1.5, 3)); // tile (3,0): high 6.05, low 5.0, slope 0.35
const gentleRamp = (x, z) => (x <= 1.5 ? 5.0 : 5.0 + 0.05 * Math.min(x - 1.5, 3)); // tile (3,0): high 5.15, low 5.0, slope 0.05
const ridgeHigh = (x, z) => 6.3 - 1.2 * Math.abs(z); // tile (3,0): high 6.3, low 4.5, slope 1.2
const ridgeLow = (x, z) => 5.2 - 1.2 * Math.abs(z); // tile (3,0): high 5.2, low 3.4, slope 1.2
const nb = (x, z, top, uid) => ({ uid: uid || ('nb-' + x + '-' + z), type: 'foundation_sq', d: { x, z, top } });

// ============================================================================
// A. shared foundation rules
// ============================================================================
console.log('\n== A. shared foundation rules ==');
check('shared constants: WALL_HEIGHT=3, FOUNDATION_STEP = WALL_HEIGHT/2 = 1.5, rise 0.3, sink 0.6, max slope 0.9, max above ground 1.5, adjacency 4.5 m',
  P.WALL_HEIGHT === 3 && P.FOUNDATION_STEP === 1.5 && P.FOUNDATION_STEP === P.WALL_HEIGHT / 2 && P.FOUNDATION_RISE === 0.3 && P.FOUNDATION_SINK === 0.6 &&
  P.FOUNDATION_MAX_SLOPE === 0.9 && P.FOUNDATION_MAX_ABOVE_GROUND === 1.5 && P.NEAR_FOUNDATION_RANGE === 4.5 && P.NEAR_FOUNDATION_RANGE === 1.5 * 3 &&
  ['foundationTerrainFit', 'foundationFitChecks', 'foundationSnapReason', 'foundationNeighbors', 'foundationTopRule'].every((k) => typeof P[k] === 'function'),
  { step: P.FOUNDATION_STEP, wall: P.WALL_HEIGHT, range: P.NEAR_FOUNDATION_RANGE });
{
  const f = fitAt(0, 0, flat(5));
  const bump = (x, z) => (Math.abs(x - 0.0) < 1e-9 && Math.abs(z - 0.0) < 1e-9 ? 5.6 : 5.0); // spike only at centroid
  const edgeBump = (x, z) => (Math.abs(x - 1.5) < 1e-9 && Math.abs(z + 1.5) < 1e-9 ? 5.4 : 5.0); // spike only at a vertex
  const fb = P.foundationTerrainFit(sq(0, 0), bump), fe = P.foundationTerrainFit(sq(0, 0), edgeBump);
  check('foundationTerrainFit samples footprint vertices + edge midpoints + centroid and reports high/low/slope/nominal = high+0.3',
    f.ok && near(f.high, 5) && near(f.low, 5) && near(f.slope, 0) && near(f.nominal, 5.3) &&
    fb.ok && near(fb.high, 5.6) && near(fb.low, 5.0) && near(fb.nominal, 5.9) &&
    fe.ok && near(fe.high, 5.4) && near(fe.low, 5.0) && near(fe.nominal, 5.7),
    { flat: f, centroidBump: fb, vertexBump: fe });
  const fu = P.foundationTerrainFit(sq(0, 0), upRamp);
  const g = P.foundationTerrainFit(sq(3, 0), upRamp), gr = P.foundationTerrainFit(sq(3, 0), gentleRamp);
  check('foundationTerrainFit ramp fits: flat tile high 5/nominal 5.3; uphill tile (3,0) high 6.05 low 5.0 slope 0.35 nominal 6.35; gentle ramp high 5.15 slope 0.05',
    fu.ok && near(fu.high, 5.0, 1e-9) && near(fu.low, 5.0, 1e-9) &&
    g.ok && near(g.high, 6.05) && near(g.low, 5.0) && near(g.slope, 0.35) && near(g.nominal, 6.35) &&
    gr.ok && near(gr.high, 5.15) && near(gr.low, 5.0) && near(gr.slope, 0.05) && near(gr.nominal, 5.45),
    { fu, g, gr });
  const bad = P.foundationTerrainFit(sq(0, 0), () => NaN), badPoly = P.foundationTerrainFit([[0, 0], [1, 0]], flat(5));
  check('foundationTerrainFit refuses non-finite terrain and degenerate footprints (fit.ok=false)',
    bad.ok === false && badPoly.ok === false && P.foundationTopRule(sq(0, 0), 0, 0, 5.3, () => NaN, []).reason === 'no_terrain_support' &&
    P.foundationTopRule(sq(0, 0), 0, 0, NaN, flat(5), []).reason === 'bad_position', { bad, badPoly });
}
{
  const fit = { ok: true, high: 5.0, low: 4.0, slope: 0.5 };
  const c = (top, patch) => P.foundationFitChecks({ ...fit, ...(patch || {}) }, top);
  const ok0 = c(5.02), low0 = c(5.0199), hi0 = c(6.5), hi1 = c(6.5001), lo0 = c(4.0), lo1 = c(3.9999), sl0 = c(5.02, { slope: 0.9 }), sl1 = c(5.02, { slope: 0.9001 });
  check('foundationFitChecks boundaries: sharedLevel high <= top-0.02; maxAboveGround top-high <= 1.5; aboveLowest top >= low; slope <= 0.9',
    ok0.sharedLevel && !low0.sharedLevel && ok0.maxAboveGround && ok0.aboveLowest && ok0.slope &&
    hi0.maxAboveGround && !hi1.maxAboveGround && lo0.aboveLowest && !lo1.aboveLowest && sl0.slope && !sl1.slope,
    { ok0, low0, hi0, hi1, lo0, lo1, sl0, sl1 });
}
{
  const R = P.foundationSnapReason;
  const base = { ok: true, high: 5.0, low: 4.0, slope: 0.2 };
  const table = [
    [R(base, 6.6, 0), 'too far off the ground'],
    [R(base, 6.6, 1), 'too far off the ground for this step'],
    [R(base, 3.5, -1), 'fully under the terrain'],
    [R({ ...base, high: 5.3, low: 4.0 }, 5.3, 0), 'ground rises above this foundation'],
    [R({ ...base, high: 5.3, low: 4.0 }, 5.3, 1), 'ground rises above this stepped foundation'],
    [R({ ...base, high: 5.3, low: 4.0 }, 5.3, -1), 'buried in the terrain'],
    [R({ ...base, slope: 1.0 }, 5.3, 0), 'ground is too steep'],
    [R(base, 5.3, 0), ''],
    [R({ ok: false }, 5.3, 0), 'no terrain under this spot'],
  ];
  check('foundationSnapReason: floating (step-aware) first, then fully under, buried/ground-rises (step-aware), steep; empty string when legal',
    table.every(([got, want]) => got === want), table.map(([got, want]) => ({ got, want })));
}
{
  const builds = [
    nb(0, 0, 5.3, 'a'),
    { uid: 'wall-x', type: 'wall', d: { x: 3, z: 0, top: 5.3 } },
    { id: 'piece-tri', type: 'foundation_tri', d: { x: 0, z: 4.5 }, maxY: 6.8 }, // client piece shape: id + maxY
    nb(0, 0.004, 5.3, 'same-eps'),
  ];
  const N = (requested, x, z, list) => P.foundationNeighbors(requested, x, z, list === undefined ? builds : list);
  const sameAtRange = N(5.3, 4.5, 0); // |(4.5,0)-(0,0)| = 4.5 exactly
  const sameOut = N(5.3, 4.5001, 0);
  const stepUp = N(6.8, 3, 0);
  const stepDown = N(3.8, 3, 0);
  const notStep = N(6.79, 3, 0);
  const nearSameEps = N(5.304, 3, 0);
  const outsideSameEps = N(5.306, 3, 0);
  const clientShape = N(8.3, 0, 6.0, [{ id: 'piece-tri', type: 'foundation_tri', d: { x: 0, z: 4.5 }, maxY: 6.8 }]);
  const wallIgnored = N(5.3, 3, 0, [{ uid: 'wall-x', type: 'wall', d: { x: 0, z: 0, top: 5.3 } }]);
  check('foundationNeighbors: 4.5 m inclusive range (4.5001 refused), exact 1.5 m step / 0.005 m same-level tolerance, uid/top returned, walls ignored, client {id,maxY} shape read',
    sameAtRange.nearSame && sameAtRange.nearSame.uid === 'a' && near(sameAtRange.nearSame.top, 5.3) && !sameOut.nearSame && !sameOut.nearStep &&
    stepUp.nearStep && stepUp.nearStep.uid === 'a' && stepUp.step === 1 && near(stepUp.nearStep.top, 5.3) && !stepUp.nearSame &&
    stepDown.nearStep && stepDown.step === -1 && !stepDown.nearSame &&
    !notStep.nearStep && !notStep.nearSame && nearSameEps.nearSame && !outsideSameEps.nearSame &&
    clientShape.nearStep && clientShape.nearStep.uid === 'piece-tri' && clientShape.step === 1 && near(clientShape.nearStep.top, 6.8) &&
    !wallIgnored.nearSame && !wallIgnored.nearStep,
    { sameAtRange, sameOut, stepUp, stepDown, notStep, nearSameEps, outsideSameEps, clientShape, wallIgnored });
}
{
  const T = (h, requested, builds, x = 3, z = 0, type = 'foundation_sq') => P.foundationTopRule(sq(x, z, 0, type), x, z, requested, h, builds || []);
  const one = [nb(0, 0, 5.3, 'base')];
  // 1. free local placement: terrain max + 0.3, no neighbour needed.
  const local = T(flat(5), 5.3, []);
  const localWithNb = T(flat(5), 5.3, one);
  const localNominal = T(upRamp, 6.35, []); // local ignores the 0.35 slope (free placement follows terrain)
  // 2. same-level snapped join on a gentle slope.
  const shared = T(gentleRamp, 5.3, one);
  const sharedHigh = T(flat(5.3), 5.3, one); // local ground == top -> buried lip refused (high <= top-0.02)
  const sharedTooLow = T(flat(3.0), 5.3, one); // top - high = 2.3 > 1.5 (ground too far below a same-level slab)
  // 3. +1.5 step.
  const up = T(upRamp, 6.8, one);
  const upBoundaryOk = T(flat(5.3), 6.8, one); // top - high = 1.5 exactly
  const upBoundaryBad = T(flat(5.29), 6.8, one); // top - high = 1.51
  const upTooLow = T(flat(5.0), 6.8, one);
  const upGroundAbove = T(flat(6.79), 6.8, one); // high > top-0.02
  const upSteep = T(ridgeHigh, 6.8, one);
  // 4. -1.5 step.
  const dnOne = [nb(0, 0, 6.8, 'base-high')];
  const down = T(flat(4.9), 5.3, dnOne); // local nominal 5.2 != requested 5.3, so this really is a snapped step, not a free local slab
  const downBuried = T(flat(5.3), 5.3, dnOne);
  const downUnder = T(flat(6.5), 5.3, dnOne);
  const downTooHigh = T(flat(5.0), 6.8, [nb(0, 0, 8.3, 'base-vhigh')]);
  const downSteep = T(ridgeLow, 5.3, dnOne);
  // 5. exact half-wall is required: a forged top 0.1 m off the step is not a join.
  const forgedOffset = T(flat(5.3), 6.9, one);
  const forgedBelow = T(flat(5.0), 6.7, one);
  // 6. adjacency range through the full rule (neighbour 4.5 m away works, 4.51 m does not).
  const farOk = T(gentleRamp, 5.3, [nb(7.5, 0, 5.3, 'far')]);
  const farNo = T(gentleRamp, 5.3, [nb(7.51, 0, 5.3, 'far')]);
  // 7. square and triangle foundations share the same rule.
  const triUp = T(upRamp, 6.8, one, 3, 0, 'foundation_tri');
  const triShared = T(gentleRamp, 5.3, one, 3, 0, 'foundation_tri');
  check('foundationTopRule mode "local": free top = local terrain max + 0.3 anywhere (takes precedence over a neighbour), no adjacency needed',
    local.ok && local.mode === 'local' && local.step === 0 && near(local.top, 5.3) && near(local.localNominal, 5.3) &&
    localWithNb.ok && localWithNb.mode === 'local' && localWithNb.nearSame === null &&
    localNominal.ok && localNominal.mode === 'local' && near(localNominal.top, 6.35) && localNominal.fit.slope > 0.3,
    { local, localWithNb, localNominal });
  check('foundationTopRule mode "shared": same-level edge-flush join legal on a gentle slope (high <= top-0.02, top-high <= 1.5, top >= low, slope <= 0.9)',
    shared.ok && shared.mode === 'shared' && shared.step === 0 && near(shared.top, 5.3) && shared.nearSame === 'base' && shared.nearStep === null &&
    shared.checks.nearSame === true && shared.checks.nearStep === false && shared.checks.sharedLevel && shared.checks.slope && shared.checks.maxAboveGround && shared.checks.aboveLowest,
    shared);
  check('foundationTopRule same-level join refused when local ground reaches the top (high > top-0.02 => buried lip, sharedLevel false) or sits > 1.5 m below the top (flat 3.0: top-high 2.3, only maxAboveGround false)',
    sharedHigh.ok === false && sharedHigh.reason === 'bad_ground_fit' && sharedHigh.detail.checks.sharedLevel === false && sharedHigh.detail.checks.maxAboveGround === true && sharedHigh.detail.nearSame === 'base' &&
    sharedTooLow.ok === false && sharedTooLow.reason === 'bad_ground_fit' && sharedTooLow.detail.checks.sharedLevel === true && sharedTooLow.detail.checks.maxAboveGround === false &&
    sharedTooLow.detail.checks.slope === true && sharedTooLow.detail.checks.aboveLowest === true && near(sharedTooLow.detail.reliefAboveLocalMax, 2.3, 1e-6) &&
    P.foundationSnapReason(sharedHigh.fit, 5.3, 0) === 'ground rises above this foundation' && P.foundationSnapReason(sharedTooLow.fit, 5.3, 0) === 'too far off the ground',
    { sharedHigh, sharedTooLow });
  check('foundationTopRule mode "step_up": +1.5 m legal only when local terrain is high enough (top-localHigh = 0.75 here; high <= top-0.02; slope 0.35)',
    up.ok && up.mode === 'step_up' && up.step === 1 && near(up.top, 6.8) && up.nearStep === 'base' && up.nearSame === null &&
    near(up.top - up.fit.high, 0.75, 1e-6) && up.fit.high <= up.top - 0.02 + 1e-9 && up.checks.nearStep === true && up.checks.nearSame === false &&
    up.checks.sharedLevel && up.checks.slope && up.checks.maxAboveGround && up.checks.aboveLowest,
    up);
  check('foundationTopRule +1.5 boundary: top-high == 1.5 exactly is legal (flat 5.3); 5.29 (1.51 m above) is refused bad_ground_fit with maxAboveGround the only failing check',
    upBoundaryOk.ok && upBoundaryOk.mode === 'step_up' && upBoundaryOk.step === 1 && near(upBoundaryOk.top - upBoundaryOk.fit.high, 1.5, 1e-9) &&
    upBoundaryBad.ok === false && upBoundaryBad.reason === 'bad_ground_fit' && upBoundaryBad.detail.checks.maxAboveGround === false &&
    upBoundaryBad.detail.checks.sharedLevel === true && upBoundaryBad.detail.checks.slope === true && upBoundaryBad.detail.checks.aboveLowest === true &&
    P.foundationSnapReason(upBoundaryBad.fit, 6.8, 1) === 'too far off the ground for this step',
    { upBoundaryOk, upBoundaryBad: upBoundaryBad.detail });
  check('foundationTopRule +1.5 over too-low ground is refused bad_ground_fit: flat 5.0 needs 1.8 m > 1.5 m, detail reports nearStep/step 1, only maxAboveGround fails',
    upTooLow.ok === false && upTooLow.reason === 'bad_ground_fit' && upTooLow.detail.step === 1 && upTooLow.detail.nearStep === 'base' && near(upTooLow.detail.expected, 5.3) &&
    near(upTooLow.detail.got, 6.8) && near(upTooLow.detail.localHigh, 5.0) && near(upTooLow.detail.reliefAboveLocalMax, 1.8) &&
    upTooLow.detail.checks.maxAboveGround === false && upTooLow.detail.checks.sharedLevel === true && upTooLow.detail.checks.slope === true && upTooLow.detail.checks.aboveLowest === true,
    upTooLow.detail);
  check('foundationTopRule +1.5 refused when the local ground rises above the stepped top (high 6.79 > top-0.02) or slope > 0.9 (ridge slope 1.2): bad_ground_fit',
    upGroundAbove.ok === false && upGroundAbove.reason === 'bad_ground_fit' && upGroundAbove.detail.checks.sharedLevel === false && upGroundAbove.detail.checks.slope === true && upGroundAbove.detail.checks.maxAboveGround === true &&
    P.foundationSnapReason(upGroundAbove.fit, 6.8, 1) === 'ground rises above this stepped foundation' &&
    upSteep.ok === false && upSteep.reason === 'bad_ground_fit' && upSteep.detail.checks.slope === false && upSteep.detail.checks.sharedLevel === true && upSteep.detail.checks.maxAboveGround === true && upSteep.detail.checks.aboveLowest === true &&
    P.foundationSnapReason(upSteep.fit, 6.8, 1) === 'ground is too steep',
    { upGroundAbove: upGroundAbove.detail, upSteep: upSteep.detail });
  check('foundationTopRule mode "step_down": -1.5 m legal when local ground is around the lower level (flat 4.9 under top 5.3 beside a 6.8 neighbour; local nominal 5.2 so it is a join, not a free local slab)',
    down.ok && down.mode === 'step_down' && down.step === -1 && near(down.top, 5.3) && down.nearStep === 'base-high' && down.nearSame === null &&
    near(down.top - down.fit.high, 0.4) && down.checks.nearStep === true && down.checks.nearSame === false &&
    down.checks.sharedLevel && down.checks.slope && down.checks.maxAboveGround && down.checks.aboveLowest,
    down);
  check('foundationTopRule -1.5 buried/under terrain refused bad_ground_fit: flat 5.3 fails sharedLevel only ("buried in the terrain"); flat 6.5 also fails aboveLowest ("fully under the terrain")',
    downBuried.ok === false && downBuried.reason === 'bad_ground_fit' && downBuried.detail.step === -1 && downBuried.detail.nearStep === 'base-high' &&
    downBuried.detail.checks.sharedLevel === false && downBuried.detail.checks.slope === true && downBuried.detail.checks.maxAboveGround === true && downBuried.detail.checks.aboveLowest === true &&
    P.foundationSnapReason(downBuried.fit, 5.3, -1) === 'buried in the terrain' &&
    downUnder.ok === false && downUnder.reason === 'bad_ground_fit' && downUnder.detail.checks.sharedLevel === false && downUnder.detail.checks.aboveLowest === false && downUnder.detail.checks.maxAboveGround === true &&
    P.foundationSnapReason(downUnder.fit, 5.3, -1) === 'fully under the terrain',
    { downBuried: downBuried.detail, downUnder: downUnder.detail });
  check('foundationTopRule -1.5 too high above low ground refused: flat 5.0 beside a 8.3 neighbour => top-high 1.8 > 1.5, only maxAboveGround fails',
    downTooHigh.ok === false && downTooHigh.reason === 'bad_ground_fit' && downTooHigh.detail.step === -1 && downTooHigh.detail.nearStep === 'base-vhigh' &&
    near(downTooHigh.detail.reliefAboveLocalMax, 1.8) && downTooHigh.detail.checks.maxAboveGround === false && downTooHigh.detail.checks.sharedLevel === true &&
    downTooHigh.detail.checks.aboveLowest === true && downTooHigh.detail.checks.slope === true &&
    P.foundationSnapReason(downTooHigh.fit, 6.8, -1) === 'too far off the ground',
    downTooHigh.detail);
  check('foundationTopRule -1.5 too steep refused (ridge slope 1.2 with local high 5.2/low 3.4): bad_ground_fit with only slope failing',
    downSteep.ok === false && downSteep.reason === 'bad_ground_fit' && downSteep.detail.step === -1 && downSteep.detail.nearStep === 'base-high' && downSteep.detail.checks.slope === false &&
    downSteep.detail.checks.sharedLevel === true && downSteep.detail.checks.maxAboveGround === true && downSteep.detail.checks.aboveLowest === true &&
    P.foundationSnapReason(downSteep.fit, 5.3, -1) === 'ground is too steep',
    downSteep.detail);
  check('foundationTopRule requires the exact half-wall offset: forged tops +0.1 above / -0.1 below the step (6.9 / 6.7 beside 5.3) are refused bad_ground_fit with no neighbour match',
    forgedOffset.ok === false && forgedOffset.reason === 'bad_ground_fit' && forgedOffset.detail.nearStep === null && forgedOffset.detail.nearSame === null && forgedOffset.detail.step === 0 &&
    forgedBelow.ok === false && forgedBelow.reason === 'bad_ground_fit' && forgedBelow.detail.nearStep === null && forgedBelow.detail.nearSame === null && forgedBelow.detail.step === 0,
    { forgedOffset: forgedOffset.detail, forgedBelow: forgedBelow.detail });
  check('foundationTopRule adjacency range is 4.5 m: same-level join accepted with the neighbour 4.5 m away, refused (bad_ground_fit, no neighbour) at 4.51 m',
    farOk.ok && farOk.mode === 'shared' && farOk.nearSame === 'far' &&
    farNo.ok === false && farNo.reason === 'bad_ground_fit' && farNo.detail.nearSame === null && farNo.detail.nearStep === null && near(farNo.detail.expected, 5.45),
    { farOk, farNo: farNo.detail });
  check('foundationTopRule square and triangle foundations use the same rule: triangle (3,0) gets step_up at 6.8 and shared at 5.3 on the matching terrain',
    triUp.ok && triUp.mode === 'step_up' && triUp.step === 1 && near(triUp.top, 6.8) && triUp.nearStep === 'base' &&
    triShared.ok && triShared.mode === 'shared' && triShared.step === 0 && near(triShared.top, 5.3),
    { triUp, triShared });
}

// ============================================================================
// B. authoritative human build:add through the real Room
// ============================================================================
console.log('\n== B. Room build:add authority (custom heightAt) ==');
let seq = 0;
function mkRoom(name, heightAt) {
  const r = new Room(name); clearInterval(r.timer);
  r.sent = []; r._msg = {};
  r.broadcast = (m) => { r.sent.push(m); if (m && m.t) r._msg[m.t] = (r._msg[m.t] || 0) + 1; };
  r.agents.terrainWalker.navigator = new TerrainNavigator({ heightAt });
  r.enableWorldView({ heightAt, resources: [], trees: [], hemp: [], berries: [] });
  return r;
}
const slotItem = (inv, id, count) => { const i = inv.findIndex((s) => !s); inv[i < 0 ? inv.length - 1 : i] = { id, count }; return inv; };
const invCount = (inv, id) => inv.filter((s) => s && s.id === id).reduce((n, s) => n + s.count, 0);
function addClient(r, heightAt, wood = 9000) {
  const id = 'tester' + String(++seq).padStart(4, '0');
  const c = { id, name: 'Stepped Tester', color: '#4f8fc0', guestId: id, remoteAddress: '127.0.0.1', guestName: 'Stepped Tester', guestColor: '#4f8fc0', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
  r.join(c); c.sent.length = 0;
  const inv = new Array(30).fill(null); slotItem(inv, 'build_plan', 1); slotItem(inv, 'wood', wood);
  c.profile.inventory = inv;
  c.player.x = 0; c.player.y = heightAt(0, 6); c.player.z = 6; c.player.alive = true; c.player.health = 100;
  return c;
}
// Client-style foundation descriptor. Only type/x/z/yaw/top are a request; the
// rest (bottom/minY/maxY/mode/step/poly) is what a modified client might forge.
function desc(x, z, top, extra) {
  return { type: 'foundation_sq', x, z, cx: x, cz: z, yaw: 0, top, bottom: top - 0.6, minY: top - 0.6, maxY: top, poly: sq(x, z), ...(extra || {}) };
}
function sendBuild(r, c, nid, d) {
  c.sent.length = 0; r.sent.length = 0; r._msg = {};
  r.handleOp(c, { op: 'build:add', nid, d });
  const uid = c.id + ':b' + nid;
  return { uid, rej: c.sent.filter((m) => m.t === 'build:rejected'), invSets: c.sent.filter((m) => m.t === 'inventory:set'), rec: r.world.builds.get(uid), msgs: { ...r._msg }, broadcasts: r.sent.slice() };
}
const H = P.WALL_HEIGHT;

// ---- Room A: gentle uphill ramp (x > 1.5) + low bowl at (0,3) ---------------
const hA = (x, z) => upRamp(x, z) - 0.35 * Math.exp(-(x * x + (z - 3) * (z - 3)) / 1.0);
{
  const fitA0 = fitAt(0, 0, hA), fitA3 = fitAt(3, 0, hA), fitA03 = fitAt(0, 3, hA);
  check('Room A terrain sanity: (0,0) flat top 5.0/nominal 5.3; (3,0) uphill high 6.05 low 5.0 slope 0.35; (0,3) low bowl high ~4.996 low 4.65, 6.8 is ~1.80 m above local max',
    near(fitA0.high, 5.0, 1e-6) && near(fitA0.nominal, 5.3, 1e-6) &&
    near(fitA3.high, 6.05, 1e-6) && near(fitA3.low, 4.996111851211615, 1e-6) && near(fitA3.slope, 0.35, 2e-3) &&
    near(fitA03.high, 4.996111851211615, 1e-6) && near(fitA03.low, 4.65, 1e-6) && fitA03.nominal + 1.5 - fitA03.high > 1.5 + 0.1,
    { fitA0, fitA3, fitA03 });
  const r = mkRoom('stepped_unit_A', hA), c = addClient(r, hA);
  check('Room A client inventory: reusable build_plan x1 + 9000 wood, alive player', invCount(c.profile.inventory, 'build_plan') === 1 && invCount(c.profile.inventory, 'wood') === 9000 && c.player.alive && c.player.health === 100);

  // A1. forged high step with no existing foundation: never local, no neighbour -> bad_ground_fit.
  const a1 = sendBuild(r, c, 1, desc(3, 0, 6.8));
  const a1d = r._foundationBuildDescriptor(desc(3, 0, 6.8));
  check('Room A: a +1.5 top with no existing foundation is refused bad_ground_fit (not local, no neighbour), nothing charged or built',
    a1.rej.length === 1 && a1.rej[0].reason === 'bad_ground_fit' && !a1.rec && r.world.builds.size === 0 && invCount(c.profile.inventory, 'wood') === 9000 && invCount(c.profile.inventory, 'build_plan') === 1 && a1.msgs['build:add'] === undefined && a1.invSets.length === 0 &&
    a1d.ok === false && a1d.reason === 'bad_ground_fit' && a1d.detail.nearSame === null && a1d.detail.nearStep === null && near(a1d.detail.expected, fitA3.nominal) && near(a1d.detail.got, 6.8),
    { rej: a1.rej, direct: a1d });

  // A2. first foundation: valid local foundation, server derives top/bottom/poly.
  const a2 = sendBuild(r, c, 1, desc(0, 0, 5.3));
  const d2 = a2.rec && a2.rec.d;
  check('Room A: valid local foundation on flat terrain accepted; server stores its own poly, top = local max + 0.3 = 5.3, bottom = local low - 0.6, mode local/step 0; costs 200 wood once, plan kept',
    a2.rej.length === 0 && !!a2.rec && a2.rec.uid === c.id + ':b1' && a2.rec.owner === c.id && a2.rec.nid === 1 && a2.rec.type === 'foundation_sq' && a2.rec.tier === 'wood' &&
    d2 && near(d2.top, 5.3) && near(d2.maxY, 5.3) && near(d2.bottom, fitA0.low - P.FOUNDATION_SINK) && near(d2.minY, d2.bottom) && d2.mode === 'local' && d2.step === 0 && d2.yaw === 0 &&
    d2.x === 0 && d2.z === 0 && d2.cx === 0 && d2.cz === 0 && JSON.stringify(d2.poly) === JSON.stringify(sq(0, 0)) &&
    invCount(c.profile.inventory, 'wood') === 8800 && invCount(c.profile.inventory, 'build_plan') === 1 && a2.msgs['build:add'] === 1 && a2.invSets.length === 1 && a2.invSets[0].reason === 'build:add' && near(a2.invSets[0].cost.wood, 200) &&
    a2.broadcasts.some((m) => m.t === 'build:add' && m.uid === a2.uid && m.owner === c.id && m.d === d2),
    { rej: a2.rej, rec: a2.rec, wood: invCount(c.profile.inventory, 'wood'), msgs: a2.msgs });

  // A3. same-level snap on ground that rises above the shared top -> buried lip, refused.
  const a3 = sendBuild(r, c, 2, desc(3, 0, 5.3));
  const a3d = r._foundationBuildDescriptor(desc(3, 0, 5.3));
  check('Room A: same-level snapped top 5.3 over the rising ramp (local high 6.05 > 5.28) is refused bad_ground_fit (sharedLevel false), no materials consumed, one build stays',
    a3.rej.length === 1 && a3.rej[0].reason === 'bad_ground_fit' && !a3.rec && r.world.builds.size === 1 && invCount(c.profile.inventory, 'wood') === 8800 && a3.msgs['build:add'] === undefined && a3.invSets.length === 0 &&
    a3d.ok === false && a3d.reason === 'bad_ground_fit' && a3d.detail.nearSame === c.id + ':b1' && a3d.detail.checks.sharedLevel === false &&
    a3d.detail.checks.slope === true && a3d.detail.checks.maxAboveGround === true && a3d.detail.checks.aboveLowest === true && near(a3d.detail.localHigh, fitA3.high) && near(a3d.detail.got, 5.3),
    { rej: a3.rej, direct: a3d });

  // A4. forged top 6.7: above ground max but not local nominal and not exactly one step -> refused.
  const a4 = sendBuild(r, c, 2, desc(3, 0, 6.7));
  const a4d = r._foundationBuildDescriptor(desc(3, 0, 6.7));
  check('Room A: forged top 6.7 (0.1 below the half-wall step) is refused bad_ground_fit with no nearSame/nearStep, no materials consumed',
    a4.rej.length === 1 && a4.rej[0].reason === 'bad_ground_fit' && !a4.rec && r.world.builds.size === 1 && invCount(c.profile.inventory, 'wood') === 8800 &&
    a4d.ok === false && a4d.detail.nearSame === null && a4d.detail.nearStep === null && near(a4d.detail.expected, fitA3.nominal) && near(a4d.detail.got, 6.7),
    { rej: a4.rej, direct: a4d });

  // A5. deliberately forged +1.5 high step over too-low ground (low bowl at (0,3)),
  // with a forged polygon pointing at the high ramp and forged bottom/mode/step.
  const forgedHigh = desc(0, 3, 6.8, { bottom: 0, minY: 0, maxY: 9999, mode: 'local', step: 1, poly: [[100, 100], [101, 100], [101, 101]] });
  const a5 = sendBuild(r, c, 3, forgedHigh);
  const a5d = r._foundationBuildDescriptor(forgedHigh);
  check('Room A: forged +1.5 step at (0,3) over too-low ground (~1.80 m above local max) is refused bad_ground_fit; only maxAboveGround fails; forged poly/bottom/mode ignored',
    a5.rej.length === 1 && a5.rej[0].reason === 'bad_ground_fit' && !a5.rec && r.world.builds.size === 1 && invCount(c.profile.inventory, 'wood') === 8800 && a5.msgs['build:add'] === undefined && a5.invSets.length === 0 &&
    a5d.ok === false && a5d.reason === 'bad_ground_fit' && a5d.detail.nearSame === null && a5d.detail.nearStep === c.id + ':b1' && a5d.detail.step === 1 &&
    near(a5d.detail.localHigh, fitA03.high) && near(a5d.detail.localLow, fitA03.low) && near(a5d.detail.reliefAboveLocalMax, 6.8 - fitA03.high) && a5d.detail.reliefAboveLocalMax > 1.5 &&
    a5d.detail.checks.maxAboveGround === false && a5d.detail.checks.sharedLevel === true && a5d.detail.checks.slope === true && a5d.detail.checks.aboveLowest === true,
    { rej: a5.rej, direct: a5d, builds: r.world.builds.size, wood: invCount(c.profile.inventory, 'wood') });

  // A6. valid +1.5 stepped foundation accepted; forged extras are all overwritten by the server.
  const forgedExtras = { bottom: 12345, minY: 12345, maxY: 99999, mode: 'local', step: 0, poly: [[100, 100], [101, 100], [101, 101]] };
  const a6 = sendBuild(r, c, 2, desc(3, 0, 6.8, forgedExtras));
  const d6 = a6.rec && a6.rec.d;
  check('Room A: +1.5 stepped foundation at (3,0) top 6.8 accepted on the uphill ramp; stored top/step/mode/poly/bottom are server-derived (forged bottom/mode/step/poly ignored); 200 wood charged',
    a6.rej.length === 0 && !!a6.rec && a6.rec.uid === c.id + ':b2' && a6.rec.type === 'foundation_sq' && a6.rec.tier === 'wood' &&
    d6 && near(d6.top, 6.8) && near(d6.maxY, 6.8) && near(d6.bottom, fitA3.low - P.FOUNDATION_SINK) && near(d6.minY, d6.bottom) && d6.mode === 'step_up' && d6.step === 1 && d6.yaw === 0 &&
    d6.x === 3 && d6.z === 0 && d6.cx === 3 && d6.cz === 0 && JSON.stringify(d6.poly) === JSON.stringify(sq(3, 0)) &&
    d6.bottom !== 12345 && d6.maxY !== 99999 && d6.mode !== 'local' && d6.step !== 0 &&
    invCount(c.profile.inventory, 'wood') === 8600 && invCount(c.profile.inventory, 'build_plan') === 1 && a6.msgs['build:add'] === 1 && a6.invSets.length === 1 &&
    a6.broadcasts.some((m) => m.t === 'build:add' && m.uid === a6.uid && near(m.d.top, 6.8) && m.d.step === 1 && m.d.mode === 'step_up'),
    { rej: a6.rej, rec: a6.rec, wood: invCount(c.profile.inventory, 'wood') });

  const modeByUid = [...r.world.builds.values()].map((b) => b.d.mode + ':' + b.d.step).sort();
  const topPair = [...r.world.builds.values()].map((b) => b.d.top).sort((x, y) => x - y);
  check('Room A final: exactly 2 builds, real world tops differ by exactly 1.5 m (5.3 -> 6.8), modes local + step_up, 400 wood total spent, 2 build:add broadcasts only for accepted placements',
    r.world.builds.size === 2 && near(topPair[1] - topPair[0], P.FOUNDATION_STEP) && modeByUid.join(',') === 'local:0,step_up:1' &&
    invCount(c.profile.inventory, 'wood') === 8600 && invCount(c.profile.inventory, 'build_plan') === 1 && r.sent.filter((m) => m.t === 'build:add').length === 1 && r._msg['build:add'] === 1 && r._msg['build:rejected'] === undefined,
    { builds: r.world.builds.size, topPair, modeByUid, wood: invCount(c.profile.inventory, 'wood') });

  // persistence: the stepped record survives export/restore unchanged.
  const exported = r.exportState();
  const r2 = mkRoom('stepped_unit_A_restore', hA); r2.restoreState(clone(exported));
  const restored = r2.world.builds.get(c.id + ':b2'), restoredLocal = r2.world.builds.get(c.id + ':b1');
  check('Room A persistence: export/restore keeps both foundation records with uid, owner, server-derived top/bottom/step/mode/poly (stepped join is a real saved world fact)',
    r2.world.builds.size === 2 && restored && restored.owner === c.id && near(restored.d.top, 6.8) && near(restored.d.bottom, fitA3.low - P.FOUNDATION_SINK) && restored.d.step === 1 && restored.d.mode === 'step_up' && JSON.stringify(restored.d.poly) === JSON.stringify(sq(3, 0)) &&
    restoredLocal && near(restoredLocal.d.top, 5.3) && restoredLocal.d.mode === 'local' && near(restoredLocal.d.bottom, fitA0.low - P.FOUNDATION_SINK),
    { restored, restoredLocal });
}

// ---- Room C: same-level snapped join (mode shared) --------------------------
const hC = (x, z) => (x <= 1.5 ? 5.0 : 5.1); // gentle 0.1 slope at the shared edge, local nominal 5.4 under the second tile
{
  const fitC0 = fitAt(0, 0, hC), fitC3 = fitAt(3, 0, hC);
  const r = mkRoom('stepped_unit_C', hC), c = addClient(r, hC);
  const c1 = sendBuild(r, c, 1, desc(0, 0, 5.3));
  const c3 = sendBuild(r, c, 2, desc(3, 0, 5.35));
  const c3d = r._foundationBuildDescriptor(desc(3, 0, 5.35));
  const afterC3Builds = r.world.builds.size, afterC3Wood = invCount(c.profile.inventory, 'wood');
  const c2 = sendBuild(r, c, 2, desc(3, 0, 5.3));
  const cd = c2.rec && c2.rec.d;
  check('Room C: gentle 0.1 slope — first local foundation top 5.3; forged 5.35 (not local nominal 5.4, not a neighbour level) refused bad_ground_fit; same-level snapped 5.3 accepted as mode "shared", step 0, top diff 0, 200 wood each',
    near(fitC0.high, 5.0) && near(fitC0.nominal, 5.3) && near(fitC3.high, 5.1) && near(fitC3.low, 5.0) && near(fitC3.slope, 0.1) && near(fitC3.nominal, 5.4) &&
    c1.rej.length === 0 && c1.rec && near(c1.rec.d.top, 5.3) && c1.rec.d.mode === 'local' &&
    c3.rej.length === 1 && c3.rej[0].reason === 'bad_ground_fit' && !c3.rec && afterC3Wood === 8800 && afterC3Builds === 1 &&
    c3d.ok === false && c3d.detail.nearSame === null && c3d.detail.nearStep === null && near(c3d.detail.expected, 5.4) && near(c3d.detail.got, 5.35) &&
    c2.rej.length === 0 && cd && near(cd.top, 5.3) && cd.mode === 'shared' && cd.step === 0 && near(cd.bottom, fitC3.low - P.FOUNDATION_SINK) && JSON.stringify(cd.poly) === JSON.stringify(sq(3, 0)) &&
    r.world.builds.size === 2 && near(c2.rec.d.top - c1.rec.d.top, 0) && invCount(c.profile.inventory, 'wood') === 8600,
    { fitC0, fitC3, c1: c1.rec && c1.rec.d, c3rej: c3.rej, c2: cd, wood: invCount(c.profile.inventory, 'wood') });
}

// ---- Room B: hilltop — a -1.5 step over too-low ground is refused -----------
const hB = (x, z) => 5 + 3 * Math.exp(-(x * x + z * z) / 0.64); // tile (0,0) high 8.0; tile (3,0) high ~5.089 low 5.0 slope ~0.623
{
  const fitB0 = fitAt(0, 0, hB), fitB3 = fitAt(3, 0, hB);
  const r = mkRoom('stepped_unit_B', hB), c = addClient(r, hB);
  const b1 = sendBuild(r, c, 1, desc(0, 0, 8.3));
  const b2 = sendBuild(r, c, 2, desc(3, 0, 6.8));
  const b2d = r._foundationBuildDescriptor(desc(3, 0, 6.8));
  check('Room B: hilltop local foundation top 8.3 accepted; a -1.5 step (top 6.8) over the low shoulder is refused bad_ground_fit: 1.71 m above local high (only maxAboveGround fails), no wood consumed, one build stays',
    near(fitB0.high, 8.0) && near(fitB0.nominal, 8.3) && near(fitB3.high, 5.089187649158476, 1e-6) && near(fitB3.low, 5.0, 1e-6) && near(fitB3.slope, 0.6230427990446108, 1e-6) &&
    b1.rej.length === 0 && b1.rec && near(b1.rec.d.top, 8.3) && b1.rec.d.mode === 'local' && near(b1.rec.d.bottom, fitB0.low - P.FOUNDATION_SINK) &&
    b2.rej.length === 1 && b2.rej[0].reason === 'bad_ground_fit' && !b2.rec && r.world.builds.size === 1 && invCount(c.profile.inventory, 'wood') === 8800 &&
    b2d.ok === false && b2d.detail.step === -1 && b2d.detail.nearStep === c.id + ':b1' && b2d.detail.nearSame === null &&
    near(b2d.detail.reliefAboveLocalMax, 6.8 - fitB3.high) && b2d.detail.reliefAboveLocalMax > 1.5 &&
    b2d.detail.checks.maxAboveGround === false && b2d.detail.checks.sharedLevel === true && b2d.detail.checks.slope === true && b2d.detail.checks.aboveLowest === true &&
    P.foundationSnapReason(fitB3, 6.8, -1) === 'too far off the ground',
    { fitB0, fitB3, rej: b2.rej, direct: b2d, wood: invCount(c.profile.inventory, 'wood') });
}

// ---- Room D: downhill plane — legal -1.5 step down; buried -1.5 refused -----
const hD = (x, z) => 6.8 - 0.45 * (x + 1.5); // plane slope 0.45 descending along +x: (0,0) high 6.8 low 5.45 top 7.1; (3,0) high 5.45 low 4.1; (0,3) high 6.8 low 5.45
{
  const fitD0 = fitAt(0, 0, hD), fitD3 = fitAt(3, 0, hD), fitD03 = fitAt(0, 3, hD);
  const r = mkRoom('stepped_unit_D', hD), c = addClient(r, hD);
  const d1 = sendBuild(r, c, 1, desc(0, 0, 7.1));
  const d2 = sendBuild(r, c, 2, desc(0, 3, 5.6));
  const d2d = r._foundationBuildDescriptor(desc(0, 3, 5.6));
  const afterD2Builds = r.world.builds.size, afterD2Wood = invCount(c.profile.inventory, 'wood');
  const d3 = sendBuild(r, c, 2, desc(3, 0, 5.6));
  const d3d = d3.rec && d3.rec.d;
  const topsD = [...r.world.builds.values()].map((b) => b.d.top).sort((x, y) => x - y);
  check('Room D: downhill 0.45 plane — first local top 7.1; -1.5 over ground still at 6.8 (buried: high > top-0.02) refused bad_ground_fit with only sharedLevel failing; legal -1.5 join at (3,0) accepted as top 5.6, step_down/step -1; real tops differ by 1.5 m',
    near(fitD0.high, 6.8, 1e-6) && near(fitD0.low, 5.45, 1e-6) && near(fitD0.nominal, 7.1, 1e-6) && near(fitD0.slope, 0.45, 1e-6) &&
    near(fitD3.high, 5.45, 1e-6) && near(fitD3.low, 4.1, 1e-6) && near(fitD3.slope, 0.45, 1e-6) && near(fitD03.high, 6.8, 1e-6) &&
    d1.rej.length === 0 && d1.rec && near(d1.rec.d.top, 7.1) && d1.rec.d.mode === 'local' && near(d1.rec.d.bottom, fitD0.low - P.FOUNDATION_SINK) &&
    d2.rej.length === 1 && d2.rej[0].reason === 'bad_ground_fit' && !d2.rec && afterD2Builds === 1 && afterD2Wood === 8800 &&
    d2d.ok === false && d2d.detail.step === -1 && d2d.detail.nearStep === c.id + ':b1' && d2d.detail.nearSame === null &&
    d2d.detail.checks.sharedLevel === false && d2d.detail.checks.slope === true && d2d.detail.checks.maxAboveGround === true && d2d.detail.checks.aboveLowest === true &&
    P.foundationSnapReason(fitD03, 5.6, -1) === 'buried in the terrain' &&
    d3.rej.length === 0 && d3d && near(d3d.top, 5.6) && near(d3d.maxY, 5.6) && near(d3d.bottom, fitD3.low - P.FOUNDATION_SINK) && near(d3d.minY, d3d.bottom) && d3d.mode === 'step_down' && d3d.step === -1 && JSON.stringify(d3d.poly) === JSON.stringify(sq(3, 0)) &&
    r.world.builds.size === 2 && near(topsD[1] - topsD[0], P.FOUNDATION_STEP) && near(topsD[0], 5.6) && near(topsD[1], 7.1) && invCount(c.profile.inventory, 'wood') === 8600 && invCount(c.profile.inventory, 'build_plan') === 1,
    { fitD0, fitD3, d2: d2.rej, d2direct: d2d, d3: d3d, topsD, wood: invCount(c.profile.inventory, 'wood') });
}

// ============================================================================
// C. client wiring (static, source-level; the live camera is the Edge probe)
// ============================================================================
console.log('\n== C. client placement/aim wiring (static) ==');
{
  const src = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
  const stage10 = src('client/stages/10-building-placement.js');
  const stage12 = src('client/stages/12-building-aim-ui.js');
  const sharedSrc = src('shared/building-pieces.js');
  check('client stage 10 consumes the shared manifest constants instead of private copies: WALL_H=WALL_HEIGHT, FOUND_STEP=FOUNDATION_STEP, FOUND_RISE/SINK/MAX_SLOPE/MAX_ABOVE_GROUND all from DustBuildingPieces',
    /WALL_H\s*=\s*WALL_HEIGHT/.test(stage10) && /FOUND_STEP\s*=\s*FOUNDATION_STEP/.test(stage10) && /FOUND_RISE\s*=\s*FOUNDATION_RISE/.test(stage10) &&
    /FOUND_SINK\s*=\s*FOUNDATION_SINK/.test(stage10) && /MAX_SLOPE\s*=\s*FOUNDATION_MAX_SLOPE/.test(stage10) && /MAX_ABOVE_GROUND\s*=\s*FOUNDATION_MAX_ABOVE_GROUND/.test(stage10) &&
    /foundationSnapReason\b/.test(stage10) && /WALL_HEIGHT,\s*FOUNDATION_STEP,\s*FOUNDATION_RISE,\s*FOUNDATION_SINK,\s*FOUNDATION_MAX_SLOPE/.test(stage10),
    { imports: stage10.split('\n').slice(0, 20).join(' ') });
  check('client stage 10 deriveFoundation top: snapped top = neighbour top + step*FOUNDATION_STEP; snap reason from shared foundationSnapReason sets d.bad; d.step recorded',
    /top\s*=\s*nf\.maxY\s*\+\s*step\s*\*\s*FOUND_STEP/.test(stage10) && /foundationSnapReason\(fit,\s*top,\s*step\)/.test(stage10) && /d\.step\s*=\s*step/.test(stage10) && /d\.bad\s*=\s*why/.test(stage10),
    { ok: /top\s*=\s*nf\.maxY\s*\+\s*step\s*\*\s*FOUND_STEP/.test(stage10) });
  check('client stage 12 gaze rule: GAZE = FOUNDATION_STEP * 0.8 (=1.2 m) and foundationGazeStep returns +1 at >= +GAZE, -1 at <= -GAZE, 0 inside; ray-side limits 1.4 (sq) / 1.0 (tri)',
    /const\s+FOUNDATION_GAZE\s*=\s*FOUNDATION_STEP\s*\*\s*0\.8/.test(stage12) && /function foundationGazeStep\(rayY, top\)/.test(stage12) &&
    /delta\s*>=\s*FOUNDATION_GAZE\)\s*return 1/.test(stage12) && /delta\s*<=\s*-FOUNDATION_GAZE\)\s*return -1/.test(stage12) &&
    /foundation_sq:\s*1\.4,\s*foundation_tri:\s*1\.0/.test(stage12) && /gazeStep:\s*\(rayY, top\)\s*=>\s*foundationGazeStep/.test(stage12),
    { gaze: (stage12.match(/const FOUNDATION_GAZE[^\n]*/) || [])[0] });
  check('client stage 12 offers all three levels (step 0, +1, -1) at every aimed edge socket in both candidatesFor and lookCandidatesFor, picks the gaze level as primary outline, and keeps a red invalid ghost for an illegal preferred step',
    (stage12.match(/for \(const step of \[0, 1, -1\]\)/g) || []).length >= 2 && /snapTo:\s*s\.f\.id,\s*step/.test(stage12) && /preferred:\s*step === s\.gaze/.test(stage12) &&
    /const chosen = \(c\) => !!\(c\._found && c\._found\.isPrimary && c\._found\.preferred/.test(stage12) && /\(c\.ok \|\| c\.reason !== 'too far'\)/.test(stage12),
    { count: (stage12.match(/for \(const step of \[0, 1, -1\]\)/g) || []).length });
  check('shared module is the single source: FOUNDATION_STEP defined once as WALL_HEIGHT / 2 and exported; client/server import it rather than redefining 1.5 as the step',
    /const WALL_HEIGHT = 3;/.test(sharedSrc) && /const FOUNDATION_STEP = WALL_HEIGHT \/ 2;/.test(sharedSrc) && /FOUNDATION_STEP,/.test(sharedSrc) === true &&
    !/FOUNDATION_STEP\s*=\s*1\.5/.test(stage10) && !/FOUNDATION_STEP\s*=\s*1\.5/.test(stage12),
    { stepLine: (sharedSrc.match(/const FOUNDATION_STEP[^\n]*/) || [])[0] });
}

// ============================================================================
// D. stepped base generation
// ============================================================================
console.log('\n== D. stepped base generation ==');
// A gentle rounded hill (max ground relief ~1.3 m across the shed footprint,
// slopes ~0.15-0.35) is the synthetic slope every stepped-plan assertion uses:
// it is steep enough that a single shared level is impossible but every
// doorway in the resulting stepped plan is still a walkable approach. `hill2`
// is deterministic; `hill2At(dx, dz)` is the same hill translated for the
// shifted-placement check; `inverted` raises the low tiles instead of the high
// ones (a stepped plan that must NOT be stampable there).
const hill2 = (x, z) => 10 + 1.8 * Math.exp(-((x + 1) ** 2 + (z - 2) ** 2) / 40);
const hill2At = (dx, dz) => (x, z) => hill2(x - dx, z - dz);
const inverted = (x, z) => 24 - hill2(x, z);
// Same edge order as base-blueprints NEXT_EDGE: local +z, +x, -z, -x.
const EDGE_DELTA = { 0: [0, 1], 1: [1, 0], 2: [0, -1], 3: [-1, 0] };
const cellKey = (c, r) => c + ',' + r;
{
  const flatTemplate = blueprints.generateBlueprint({ style: 'shed', seed: 'stepped-test' });
  const flatValid = blueprints.validateBlueprint(flatTemplate);
  const flatFs = flatTemplate.parts.filter((p) => p.role === 'foundation'), flatSlabs = flatTemplate.parts.filter((p) => p.role === 'slab');
  const flatWalls = flatTemplate.parts.filter((p) => p.role === 'wall');
  const flatHalf = flatTemplate.parts.filter((p) => p.type === 'half_wall');
  const P0 = { x: 0, z: 0, yaw: 0 };
  const plan = blueprints.planSteppedBlueprint(flatTemplate, P0, hill2);
  check('planSteppedBlueprint succeeds on a synthetic slope (shed seed "stepped-test", yaw 0): ok, stepped blueprint with REAL half-wall steps produced (not an all-level-0 map), baseY finite, flat template untouched (no levels, same 42 parts incl. 12 full walls + 12 roof half-wall parapets)',
    flatValid.ok && flatTemplate.levels === undefined && flatFs.length === 9 && flatSlabs.length === 9 && flatWalls.length === 12 && flatHalf.length === 12 && flatTemplate.parts.length === 42 &&
    plan.ok === true && plan.blueprint && plan.blueprint !== flatTemplate && flatTemplate.levels === undefined && flatTemplate.parts.length === 42 &&
    plan.blueprint.parts.length === 45 && plan.blueprint.parts.filter((p) => p.type === 'half_wall').length === 12 &&
    Number.isFinite(plan.baseY) && plan.blueprint.stepped === true && plan.blueprint.levels && plan.blueprint.levels.step === P.FOUNDATION_STEP && plan.blueprint.levels.max >= 1,
    { flatValid: flatValid.ok, planOk: plan.ok, reason: plan.reason, detail: plan.detail, counts: { fs: flatFs.length, slabs: flatSlabs.length, walls: flatWalls.length, halfWalls: flatHalf.length, parts: flatTemplate.parts.length } });
  if (!plan.ok) { console.log('\n' + fails + ' FAILURES ' + (total - fails) + '/' + total); process.exit(1); }
  const s = plan.blueprint, levelMap = s.levels.foundation;
  const fs = s.parts.filter((p) => p.role === 'foundation'), slabs = s.parts.filter((p) => p.role === 'slab'), walls = s.parts.filter((p) => p.role === 'wall'), stepWalls = walls.filter((w) => w.stepWall === true);
  const halfWalls = s.parts.filter((p) => p.type === 'half_wall');
  const byId = new Map(s.parts.map((p) => [p.id, p])), byCell = new Map(fs.map((f) => [cellKey(f.grid.cell[0], f.grid.cell[1]), f]));
  const fTop = (f) => f.d.top;
  const levels = fs.map((f) => levelMap[f.id]);
  const distinctTops = [...new Set(fs.map((f) => +fTop(f).toFixed(6)))].sort((a, b) => a - b);

  check('stepped blueprint shape: >=2 distinct foundation top levels; all 9 foundations carry an integer level k >= 0 with min 0; top = maxY = k*1.5 and bottom = minY = top-1.5; tops match plan.tops (baseY + k*1.5)',
    distinctTops.length >= 2 && levels.every((k) => Number.isInteger(k) && k >= 0) && Math.min(...levels) === 0 && Math.max(...levels) >= 1 &&
    fs.length === 9 && fs.every((f) => {
      const k = levelMap[f.id], top = k * P.FOUNDATION_STEP;
      return near(f.d.top, top, 1e-9) && near(f.d.maxY, top, 1e-9) && near(f.d.bottom, top - 1.5, 1e-9) && near(f.d.minY, f.d.bottom, 1e-9) &&
        near(plan.tops[f.id] - plan.baseY, top, 1e-9) && near(plan.tops[f.id], plan.baseY + top, 1e-9);
    }) && Object.keys(levelMap).length === fs.length,
    { distinctTops, levels: levels.sort((a, b) => a - b), baseY: plan.baseY, tops: plan.tops });

  // Adjacent foundation pairs (edge-sharing square tiles): difference must be 0 or exactly one 1.5 m step.
  const adjPairs = [];
  for (const f of fs) for (const [dc, dr] of [[1, 0], [0, 1]]) {
    const n = byCell.get(cellKey(f.grid.cell[0] + dc, f.grid.cell[1] + dr));
    if (!n) continue;
    const diff = fTop(n) - fTop(f), share = blueprints.shareEdgeBoundary(f.d.poly, n.d.poly);
    adjPairs.push({ a: f.id, b: n.id, diff, share });
  }
  const crossPairs = adjPairs.filter((p) => Math.abs(p.diff) > 1e-9);
  check('adjacent foundations are connected edge-flush squares whose top difference is always same-level (0) or exactly one half-wall step (1.5 m); the slope plan really contains steps and same-level joins',
    adjPairs.length === 12 && adjPairs.every((p) => p.share && (Math.abs(p.diff) <= 1e-9 || Math.abs(Math.abs(p.diff) - P.FOUNDATION_STEP) <= 1e-9)) &&
    crossPairs.length >= 2 && crossPairs.every((p) => Math.abs(Math.abs(p.diff) - P.FOUNDATION_STEP) <= 1e-9) &&
    adjPairs.some((p) => Math.abs(p.diff) <= 1e-9) && adjPairs.every((p) => { const n = byCell.get(cellKey(byId.get(p.b).grid.cell[0], byId.get(p.b).grid.cell[1])); return n && byId.get(p.a) && blueprints.shareEdgeBoundary(byId.get(p.a).d.poly, n.d.poly); }),
    { adjPairs, distinctTops });

  // Step walls: exactly one per cross-level edge, hosted on the lower tile.
  const stepWallFor = (lower, upper) => {
    const E = lower.grid.cell, U = upper.grid.cell, dc = U[0] - E[0], dr = U[1] - E[1];
    const edge = Object.keys(EDGE_DELTA).find((e) => EDGE_DELTA[e][0] === dc && EDGE_DELTA[e][1] === dr);
    return stepWalls.find((w) => w.grid.cell[0] === E[0] && w.grid.cell[1] === E[1] && w.grid.edge === Number(edge) && w.support && w.support.partId === lower.id);
  };
  const stepPairsOk = crossPairs.map((p) => {
    const A = byId.get(p.a), B = byId.get(p.b);
    const lower = fTop(A) < fTop(B) ? A : B, upper = fTop(A) < fTop(B) ? B : A;
    const sw = stepWallFor(lower, upper);
    return { a: p.a, b: p.b, lower: lower.id, upper: upper.id, edge: sw && sw.grid.edge, ok: !!(sw && sw.type === 'wall' && sw.stepWall === true && sw.partition === 'step' && sw.boundary === false && near(sw.d.base, fTop(lower), 1e-9) && near(sw.d.top, fTop(lower) + H, 1e-9) && sw.d.top >= fTop(upper) + 1.4 - 1e-6 && near(sw.d.minY, sw.d.base, 1e-9) && near(sw.d.maxY, sw.d.top, 1e-9) && JSON.stringify(sw.support) === JSON.stringify({ partId: lower.id, kind: 'edge', edge: sw.grid.edge })) };
  });
  check('every cross-level edge has exactly one real step wall hosted on the LOWER tile: base = lower top, top = lower top + WALL_HEIGHT = upper top + 1.5 m (>= upper top + 1.4), sealed non-boundary partition, not a doorway',
    stepWalls.length === crossPairs.length && stepWalls.every((w) => w.type === 'wall' && w.partition === 'step' && w.boundary === false && w.role === 'wall' && w.storey === 0) &&
    stepPairsOk.every((r) => r.ok) && crossPairs.length === 3 && stepWalls.length === 3,
    { stepWalls: stepWalls.map((w) => ({ id: w.id, cell: w.grid.cell, edge: w.grid.edge, base: w.d.base, top: w.d.top })), stepPairsOk });
  check('no doorway straddles a level change: every wall_doorway sits on an edge whose two cells are on the same level (or a boundary edge); door slots are hosted by real boundary doorway walls',
    walls.filter((w) => w.type === 'wall_doorway').every((w) => {
      const [dc, dr] = EDGE_DELTA[w.grid.edge], n = byCell.get(cellKey(w.grid.cell[0] + dc, w.grid.cell[1] + dr));
      return w.boundary === true || (n && fTop(n) === fTop(byCell.get(cellKey(w.grid.cell[0], w.grid.cell[1]))));
    }) &&
    s.slots.filter((sl) => sl.accepts.includes('door')).every((sl) => { const w = byId.get(sl.pose.hostPartId); return w && w.type === 'wall_doorway' && w.boundary === true && near(sl.pose.base, w.d.base, 1e-9) && near(sl.pose.x, w.d.cx, 1e-9) && near(sl.pose.z, w.d.cz, 1e-9); }),
    { doorways: walls.filter((w) => w.type === 'wall_doorway').map((w) => ({ id: w.id, cell: w.grid.cell, e: w.grid.edge, boundary: w.boundary })) });

  // Level regions and one exterior door per region.
  const regionOf = new Map(); let regionCount = 0;
  for (const f of fs) {
    const key = cellKey(f.grid.cell[0], f.grid.cell[1]); if (regionOf.has(key)) continue;
    regionOf.set(key, regionCount); const q = [f.grid.cell.slice()];
    while (q.length) {
      const [c, r] = q.pop(), k = fTop(byCell.get(cellKey(c, r)));
      for (const [dc, dr] of Object.values(EDGE_DELTA)) {
        const nk = cellKey(c + dc, r + dr), n = byCell.get(nk);
        if (!n || regionOf.has(nk) || fTop(n) !== k) continue;
        regionOf.set(nk, regionCount); q.push([c + dc, r + dr]);
      }
    }
    regionCount++;
  }
  const coveredRegions = new Map(); // region -> [entrance ids]
  for (const en of s.entrances || []) {
    const sl = s.slots.find((x) => x.id === en.outerSlotId), w = sl && byId.get(sl.pose.hostPartId);
    if (w && w.grid && Array.isArray(w.grid.cell)) { const rg = regionOf.get(cellKey(w.grid.cell[0], w.grid.cell[1])); if (rg !== undefined) coveredRegions.set(rg, [...(coveredRegions.get(rg) || []), en.id]); }
  }
  check('stepped base has >=2 connected level-regions and an exterior door into EVERY region (original or added step door), with a door slot per entrance',
    regionCount >= 2 && coveredRegions.size === regionCount && [...Array(regionCount).keys()].every((rg) => (coveredRegions.get(rg) || []).length >= 1) &&
    s.entrances.length === s.slots.filter((sl) => sl.accepts.includes('door')).length && s.entrances.length >= 2,
    { regionCount, coveredRegions: [...coveredRegions.entries()], entrances: s.entrances.map((e) => ({ id: e.id, outer: e.outerSlotId })) });

  // Wall / roof / slot relative offsets.
  const badWalls = [], badSlabs = [], badSlots = [];
  for (const w of walls) {
    const f = byCell.get(cellKey(w.grid.cell[0], w.grid.cell[1])); if (!f) { badWalls.push({ id: w.id, why: 'no host foundation' }); continue; }
    if (w.stepWall) {
      if (!(near(w.d.base, fTop(f), 1e-9) && near(w.d.top, fTop(f) + H, 1e-9))) badWalls.push({ id: w.id, why: 'step wall offset' });
    } else if (!(near(w.d.base, fTop(f), 1e-9) && near(w.d.top, fTop(f) + H, 1e-9) && near(w.d.minY, w.d.base, 1e-9) && near(w.d.maxY, w.d.top, 1e-9))) {
      badWalls.push({ id: w.id, base: w.d.base, top: w.d.top, fTop: fTop(f) });
    }
  }
  for (const q of slabs) {
    const f = byCell.get(cellKey(q.grid.cell[0], q.grid.cell[1])); if (!f) { badSlabs.push({ id: q.id, why: 'no host foundation' }); continue; }
    if (!(q.storey === 1 && near(q.d.top, fTop(f) + H, 1e-9) && near(q.d.maxY, q.d.top, 1e-9) && near(q.d.minY, q.d.top - 0.2, 1e-9) && (q.d.bottom === undefined || near(q.d.bottom, q.d.minY, 1e-9)))) badSlabs.push({ id: q.id, top: q.d.top, fTop: fTop(f), d: q.d });
  }
  for (const sl of s.slots) {
    const host = byId.get(sl.pose.hostPartId); if (!host) { badSlots.push({ id: sl.id, why: 'no host' }); continue; }
    const want = host.role === 'wall' ? host.d.base : host.role === 'foundation' ? fTop(host) : host.role === 'slab' ? host.d.top : NaN;
    if (!(Number.isFinite(want) && near(sl.pose.base, want, 1e-9))) badSlots.push({ id: sl.id, poseBase: sl.pose.base, want });
  }
  const slotBases = [...new Set(s.slots.map((sl) => +(sl.pose.base || 0).toFixed(6)))].sort((a, b) => a - b);
  check('walls stay at foundation top + 0..WALL_HEIGHT and roof slabs at foundation top + WALL_HEIGHT on every tile (both levels); every slot pose base follows its host wall/foundation top; furniture exists on both levels',
    walls.length === 15 && slabs.length === 9 && badWalls.length === 0 && badSlabs.length === 0 && badSlots.length === 0 &&
    slabCountPerLevel(slabs, byCell, fs, levelMap).size === distinctTops.length && slotBases.length >= 2,
    { badWalls, badSlabs, badSlots, slotBases, walls: walls.length, slabs: slabs.length });
  function slabCountPerLevel(slabsIn, byCellIn, fsIn, lm) {
    const m = new Map();
    for (const q of slabsIn) { const f = byCellIn.get(cellKey(q.grid.cell[0], q.grid.cell[1])); if (!f) continue; const top = f.d.top; m.set(top, (m.get(top) || 0) + 1); }
    return m;
  }

  const valid = blueprints.validateBlueprint(s);
  check('validateBlueprint accepts the stepped plan (walkability, doors per region, step walls, supports, stability, slots) while the flat template still validates as before',
    valid.ok === true && valid.errors.length === 0 && valid.stats && valid.stats.entrances >= 2 && valid.stats.parts === s.parts.length && valid.stats.counts.foundations === 9 &&
    flatValid.ok === true && blueprints.validateBlueprint(flatTemplate).ok === true,
    { ok: valid.ok, errors: valid.errors, stats: valid.stats });

  // Tampered stepped blueprints must be rejected: the validator really enforces the new topology.
  const noStep = clone(s); noStep.parts = noStep.parts.filter((p) => !p.stepWall);
  const vNoStep = blueprints.validateBlueprint(noStep);
  const badWallOff = clone(s); { const w = badWallOff.parts.find((p) => p.role === 'wall' && !p.stepWall); w.d.base += 0.5; w.d.top += 0.5; w.d.minY += 0.5; w.d.maxY += 0.5; }
  const vBadWall = blueprints.validateBlueprint(badWallOff);
  const badLevel = clone(s); { const id = fs.find((f) => levelMap[f.id] === 1).id; badLevel.levels.foundation[id] = 0.5; }
  const vBadLevel = blueprints.validateBlueprint(badLevel);
  const missingLevel = clone(s); { const id = fs[0].id; delete missingLevel.levels.foundation[id]; }
  const vMissing = blueprints.validateBlueprint(missingLevel);
  const badStep = clone(s); badStep.levels.step = 2.0;
  const vBadStep = blueprints.validateBlueprint(badStep);
  const badHeight = clone(s); { const f = badHeight.parts.find((p) => p.role === 'foundation' && p.d.top > 0); f.d.top += 0.5; f.d.maxY += 0.5; }
  const vBadHeight = blueprints.validateBlueprint(badHeight);
  check('validateBlueprint rejects tampered stepped plans: shifted wall base/top, non-integer/level-missing foundation level, wrong step size, foundation top off the k*1.5 lattice',
    vBadWall.ok === false && vBadWall.errors.some((e) => /wall transform\/heights bad/.test(e)) &&
    vBadLevel.ok === false && vBadLevel.errors.length > 0 && vMissing.ok === false && vMissing.errors.some((e) => /foundation level missing/.test(e)) &&
    vBadStep.ok === false && vBadStep.errors.some((e) => /levels\.step must be 1\.5/.test(e)) && vBadHeight.ok === false && vBadHeight.errors.some((e) => /foundation heights bad/.test(e)),
    { noStep: vNoStep.errors.slice(0, 3), badWall: vBadWall.errors.slice(0, 3), badLevel: vBadLevel.errors.slice(0, 3), missing: vMissing.errors.slice(0, 3), badStep: vBadStep.errors.slice(0, 3), badHeight: vBadHeight.errors.slice(0, 3) });
  // Removing the sealing step wall(s) must be rejected: a stepped level edge
  // with no step wall is an open 1.5 m drop between two rooms. (Reported to
  // building as a validator gap; the check is intentionally strict.)
  const oneStepRemoved = clone(s); { const i = oneStepRemoved.parts.findIndex((p) => p.stepWall === true); oneStepRemoved.parts.splice(i, 1); }
  const vOneStep = blueprints.validateBlueprint(oneStepRemoved);
  check('validateBlueprint rejects a stepped plan with a missing step wall (removing all or one step wall must report the missing step wall, not merely nid drift or nothing)',
    vNoStep.ok === false && vNoStep.errors.some((e) => /step wall/i.test(e)) && vOneStep.ok === false && vOneStep.errors.some((e) => /step wall/i.test(e)),
    { allRemoved: { ok: vNoStep.ok, errors: vNoStep.errors.slice(0, 4) }, oneRemoved: { ok: vOneStep.ok, errors: vOneStep.errors.slice(0, 4) } });

  // resolveSteppedLevel + player-legal build order replay.
  const rs = blueprints.resolveSteppedLevel(s, P0, hill2);
  const installed = [], replay = [];
  if (rs.ok) {
    for (const id of rs.order) {
      const f = fs.find((x) => x.id === id); const [cx, cz] = centroid(f.d.poly);
      const rule = P.foundationTopRule(f.d.poly, cx, cz, rs.tops[id], hill2, installed);
      replay.push({ id, mode: rule.ok ? rule.mode : 'FAIL', step: rule.step || 0, top: rs.tops[id] });
      if (!rule.ok) break;
      installed.push({ uid: 'plan:' + id, type: f.type, d: { x: cx, z: cz, top: rs.tops[id] } });
    }
  }
  check('resolveSteppedLevel recovers the same benchmark/baseY/levels/tops/order and a complete PLAYER-LEGAL build order: first foundation is free-local, every later one passes foundationTopRule (shared / step_up / step_down) against the already-built set, and the order contains real steps',
    rs.ok === true && near(rs.baseY, plan.baseY, 1e-9) && JSON.stringify(rs.levels) === JSON.stringify(plan.levels) && JSON.stringify(rs.order) === JSON.stringify(plan.order) &&
    JSON.stringify(rs.tops) === JSON.stringify(plan.tops) && rs.freeCount === plan.freeCount && near(rs.fill, plan.fill, 1e-9) && rs.stepped === true &&
    replay.length === fs.length && replay.every((r) => r.mode !== 'FAIL') && replay[0].mode === 'local' &&
    replay.filter((r) => r.mode === 'local').length === rs.freeCount && replay.some((r) => r.mode === 'step_down' || r.mode === 'step_up') &&
    replay.every((r) => near(r.top, rs.baseY + levelMap[r.id] * P.FOUNDATION_STEP, 1e-9)) && installed.length === fs.length,
    { rs: { ok: rs.ok, reason: rs.reason, baseY: rs.baseY, order: rs.order, freeCount: rs.freeCount }, replay });

  // The same stepped blueprint at a shifted position over the SAME translated
  // hill must resolve to the same benchmark and relative tops.
  const shifted = { x: 20, z: 10, yaw: 0 };
  const rsShift = blueprints.resolveSteppedLevel(s, shifted, hill2At(20, 10));
  check('resolveSteppedLevel at a shifted placement over the same hill translated with it (20, 10) recovers the identical baseY, levels and relative tops (terrain is sampled in world space)',
    rsShift.ok === true && near(rsShift.baseY, plan.baseY, 1e-6) && JSON.stringify(rsShift.levels) === JSON.stringify(rs.levels) &&
    Object.keys(rs.tops).every((id) => near(rsShift.tops[id], rs.tops[id], 1e-6)) && JSON.stringify(rsShift.order) === JSON.stringify(rs.order),
    { ok: rsShift.ok, reason: rsShift.reason, baseY: rsShift.baseY, expected: plan.baseY });

  const rsFlat = blueprints.resolveSteppedLevel(s, P0, flat(5));
  const rsInverted = blueprints.resolveSteppedLevel(s, P0, inverted);
  check('a stepped blueprint cannot be stamped on flat ground or on the inverted relief: resolveSteppedLevel refuses (foundations_not_stepped_placeable) instead of silently flattening it',
    rsFlat.ok === false && rsFlat.reason === 'foundations_not_stepped_placeable' && Array.isArray(rsFlat.unplaceable) && rsFlat.unplaceable.length === fs.length &&
    rsInverted.ok === false && rsInverted.reason === 'foundations_not_stepped_placeable',
    { flat: { ok: rsFlat.ok, reason: rsFlat.reason, unplaceable: rsFlat.unplaceable && rsFlat.unplaceable.length }, inverted: { ok: rsInverted.ok, reason: rsInverted.reason } });

  // construction.resolveBlueprintLevel tries the flat rule first, then the stepped plan.
  const flatBpBefore = JSON.stringify(flatTemplate);
  const rl = construction.resolveBlueprintLevel(flatTemplate, P0, hill2);
  check('construction.resolveBlueprintLevel(flat blueprint) on the slope falls back to the stepped plan: ok, mode stepped, stepped true, same baseY/levels as planSteppedBlueprint, returns the stepped blueprint with step walls, flat template untouched',
    rl.ok === true && rl.mode === 'stepped' && rl.stepped === true && near(rl.baseY, plan.baseY, 1e-9) && rl.blueprint && rl.blueprint.levels && JSON.stringify(rl.blueprint.levels) === JSON.stringify(s.levels) &&
    rl.blueprint.parts.length === s.parts.length && rl.order && rl.order.length === fs.length && JSON.stringify(flatTemplate) === flatBpBefore && flatTemplate.levels === undefined,
    { ok: rl.ok, mode: rl.mode, baseY: rl.baseY, reason: rl.reason, parts: rl.blueprint && rl.blueprint.parts.length });
  const rlStepped = construction.resolveBlueprintLevel(s, P0, hill2);
  const rlFlatGround = construction.resolveBlueprintLevel(flatTemplate, P0, flat(5));
  check('resolveBlueprintLevel on an already-stepped blueprint validates its own levels; on flat ground the flat rule succeeds as mode "flat" with all foundations at one shared top (baseY = max local + 0.3)',
    rlStepped.ok === true && rlStepped.mode === 'stepped' && near(rlStepped.baseY, plan.baseY, 1e-9) &&
    rlFlatGround.ok === true && rlFlatGround.mode === 'flat' && rlFlatGround.stepped === false && near(rlFlatGround.baseY, 5.3) && rlFlatGround.order.length === fs.length,
    { stepped: { ok: rlStepped.ok, mode: rlStepped.mode }, flat: { ok: rlFlatGround.ok, mode: rlFlatGround.mode, baseY: rlFlatGround.baseY } });

  // fitBlueprintToSite (the /basegen + /buildrequest planner) on the synthetic hill.
  const fitHill = construction.fitBlueprintToSite(flatTemplate, { x: 0, z: 0 }, { sampler: hill2, preferYaw: 0 });
  const fitHillBp = fitHill.ok && fitHill.blueprint;
  const fitHillFs = fitHillBp ? fitHillBp.parts.filter((p) => p.role === 'foundation') : [];
  const fitHillTops = [...new Set(fitHillFs.map((f) => +f.d.top.toFixed(6)))].sort((a, b) => a - b);
  const fitFlat = construction.fitBlueprintToSite(flatTemplate, { x: 0, z: 0 }, { sampler: flat(5), preferYaw: 0 });
  check('fitBlueprintToSite on the synthetic hill returns a stepped fit (ok, stepped true, stepped blueprint with >=2 lattice levels, placement.baseY = fit.baseY, order = all foundations); on flat ground it stays flat',
    fitHill.ok === true && fitHill.stepped === true && fitHillBp && fitHillBp.levels && fitHillTops.length >= 2 && fitHillFs.length === 9 && fitHill.yaw === 0 && near(fitHill.baseY, plan.baseY, 1e-6) &&
    fitHillTops.every((t) => Math.abs(t / P.FOUNDATION_STEP - Math.round(t / P.FOUNDATION_STEP)) < 1e-9) &&
    near(fitHill.placement.baseY, fitHill.baseY) && fitHill.order && fitHill.order.length === 9 && blueprints.validateBlueprint(fitHillBp).ok === true &&
    fitFlat.ok === true && fitFlat.stepped === false && near(fitFlat.baseY, 5.3) && fitFlat.blueprint.levels === undefined,
    { hill: { ok: fitHill.ok, stepped: fitHill.stepped, baseY: fitHill.baseY, yaw: fitHill.yaw, tops: fitHillTops, reason: fitHill.reason }, flat: { ok: fitFlat.ok, stepped: fitFlat.stepped, baseY: fitFlat.baseY } });

  // materializeBlueprint: absolute heights from baseY + relative stepped heights.
  const baseY = rs.ok ? rs.baseY : plan.baseY;
  const mat = blueprints.materializeBlueprint(s, { x: 0, z: 0, yaw: 0, baseY, owner: 'btest', now: 1000 });
  const matByPart = new Map(mat.builds.map((b) => [b.blueprintPartId, b]));
  const badMatF = [], badMatW = [], badMatS = [], badMatH = [];
  for (const f of fs) { const b = matByPart.get(f.id); if (!b) { badMatF.push({ id: f.id, why: 'missing' }); continue; } const k = levelMap[f.id]; const expectTop = baseY + k * P.FOUNDATION_STEP; if (!(near(b.d.top, expectTop, 1e-9) && near(b.d.maxY, expectTop, 1e-9) && near(b.d.bottom, expectTop - 1.5, 1e-9) && near(b.d.minY, b.d.bottom, 1e-9) && b.d.top !== b.d.bottom)) badMatF.push({ id: f.id, top: b.d.top, expectTop }); }
  for (const w of walls) { const b = matByPart.get(w.id); if (!b || !(near(b.d.base, baseY + w.d.base, 1e-9) && near(b.d.top, baseY + w.d.top, 1e-9) && near(b.d.minY, b.d.base, 1e-9) && near(b.d.maxY, b.d.top, 1e-9))) badMatW.push({ id: w.id, got: b && [b.d.base, b.d.top], want: [baseY + w.d.base, baseY + w.d.top] }); }
  for (const h of halfWalls) { const b = matByPart.get(h.id); if (!b || b.type !== 'half_wall' || !(near(b.d.base, baseY + h.d.base, 1e-9) && near(b.d.top, baseY + h.d.top, 1e-9) && near(b.d.top, b.d.base + 1.5, 1e-9) && near(b.d.minY, b.d.base, 1e-9) && near(b.d.maxY, b.d.top, 1e-9))) badMatH.push({ id: h.id, got: b && [b.d.base, b.d.top], want: [baseY + h.d.base, baseY + h.d.top] }); }
  for (const q of slabs) { const b = matByPart.get(q.id); if (!b || !(near(b.d.top, baseY + q.d.top, 1e-9) && near(b.d.maxY, b.d.top, 1e-9) && near(b.d.minY, b.d.top - 0.2, 1e-9))) badMatS.push({ id: q.id, got: b && b.d.top, want: baseY + q.d.top }); }
  const matTops = mat.builds.filter((b) => b.type === 'foundation_sq').map((b) => +b.d.top.toFixed(6)).sort((a, b) => a - b);
  check('materializeBlueprint: every build gets its absolute stepped height — foundations at baseY + k*1.5 with bottom top-1.5; full walls base/top at absolute foundation top + 0/3; roof slabs at absolute foundation top + 3; the 12 roof half-wall parapets at their shifted roof-slab top + 0/1.5; real materialized foundation tops still differ by 1.5 m',
    mat.builds.length === s.parts.length && mat.builds.length === 45 && badMatF.length === 0 && badMatW.length === 0 && badMatS.length === 0 && badMatH.length === 0 && halfWalls.length === 12 &&
    halfWalls.every((h) => h.role === 'half_wall' && h.storey === 1 && near(h.d.top, h.d.base + 1.5, 1e-9)) &&
    near(matTops[0], baseY) && near(matTops[matTops.length - 1], baseY + 1.5) && [...new Set(matTops)].length === 2 &&
    mat.install && near(mat.install.origin.baseY, baseY) && JSON.stringify(mat.install.blueprint.parts) === JSON.stringify(s.parts),
    { badMatF, badMatW, badMatS, badMatH, matTops: [...new Set(matTops)], baseY: baseY, parts: mat.builds.length });

  // worldGeometry + deployable bases.
  const geo = blueprints.worldGeometry(s, P0);
  const geoBad = geo.foundations.filter((g) => { const f = byId.get(g.partId); return !(near(g.top, f.d.top, 1e-9) && JSON.stringify(g.poly) === JSON.stringify(f.d.poly.map(([x, z]) => [x + P0.x, z + P0.z]))); });
  check('worldGeometry: foundation footprints are world-transformed and each carries its relative stepped top (k*1.5); approach samples carry their doorway threshold (host wall base, 0 on the lower region and 1.5 on the upper region)',
    geo.foundations.length === 9 && geoBad.length === 0 && geo.approach.length === 60 && new Set(geo.approach.map((a) => a.top)).size === 2 &&
    [...new Set(geo.approach.map((a) => a.top))].sort((a, b) => a - b).join(',') === '0,1.5' &&
    s.entrances.every((en) => { const sl = s.slots.find((x) => x.id === en.outerSlotId), w = byId.get(sl.pose.hostPartId); return geo.approach.filter((a) => a.entranceId === en.id).every((a) => near(a.top, w.d.base, 1e-9)); }),
    { f: geo.foundations.length, approach: geo.approach.length, thresholds: [...new Set(geo.approach.map((a) => a.top))] });
  const deployBaseBad = [];
  for (const d of mat.deployables) {
    const host = matByPart.get(s.parts.find((p) => p.nid === d.data.hostNid).id);
    const want = host.d.base !== undefined ? host.d.base : host.d.top;
    if (!(near(d.data.base, want, 1e-9) && near(d.data.base, (s.slots.find((sl) => sl.id === d.blueprintSlotId).pose.base) + baseY, 1e-9))) deployBaseBad.push({ uid: d.uid, type: d.type, base: d.data.base, want });
  }
  check('deployables materialize on their own level: every door sits at its host wall base, both required furnaces/chest/sleeping bag/tool cupboard at their host slab top (absolute), the 2 furnaces are distinct real deployables, and deployable bases span both levels',
    mat.deployables.length === 7 && mat.deployables.filter((d) => d.type === 'furnace').length === 2 && deployBaseBad.length === 0 && new Set(mat.deployables.map((d) => +d.data.base.toFixed(6))).size === 2,
    { deployBaseBad, bases: mat.deployables.map((d) => ({ type: d.type, base: d.data.base })) });

  // /basegen through the real command on the synthetic hill (patched terrain sampler).
  const origSample = terrain.sampleTerrain;
  terrain.sampleTerrain = hill2;
  try {
    const r = mkRoom('stepped_unit_basegen', hill2);
    const c = addClient(r, hill2, 0);
    r.spawnBot({ id: 'unusedbot', name: 'Unused Bot', position: [30, hill2(30, 30), 30], loadout: { tool: 'rock', items: [] } });
    const tx = 0, tz = 0, px = 0, pz = 7;
    c.player.x = px; c.player.z = pz; c.player.y = hill2(px, pz); c.player.alive = true; c.player.health = 100;
    const ty = hill2(tx, tz), eye = [px, c.player.y + 1.7, pz], dx = tx - eye[0], dy = ty - eye[1], dz = tz - eye[2], dl = Math.hypot(dx, dy, dz);
    c.player.pitch = Math.asin(dy / dl); c.player.headYaw = Math.atan2(-dx, -dz); c.player.yaw = c.player.headYaw;
    // Seed "stepped-test" is a 3x3 shed without an airlock: its 2 required
    // furnaces + chest + sleeping bag + cupboard pack across the two level
    // regions, so it really steps (1x6 high / 0x3 low + 3 step walls) instead
    // of falling back to the sandbox shared level or an all-level-0 plan.
    const res = commands.handleChatCommand(r, c, '/basegen shed stepped-test', { target: [tx, ty, tz] });
    const stamped = [...r.world.builds.values()], sfs = stamped.filter((b) => b.type === 'foundation_sq'), st = [...new Set(sfs.map((b) => +b.d.top.toFixed(6)))].sort((a, b) => a - b);
    const stampedBp = res.ok && res.blueprint, lev = stampedBp && stampedBp.levels && stampedBp.levels.foundation;
    const stAdjOk = (() => {
      if (!stampedBp) return false;
      const fsS = stampedBp.parts.filter((p) => p.role === 'foundation'), bc = new Map(fsS.map((f) => [cellKey(f.grid.cell[0], f.grid.cell[1]), f]));
      for (const f of fsS) for (const [dc, dr] of [[1, 0], [0, 1]]) {
        const n = bc.get(cellKey(f.grid.cell[0] + dc, f.grid.cell[1] + dr)); if (!n) continue;
        const diff = Math.abs(n.d.top - f.d.top);
        if (!(diff <= 1e-9 || Math.abs(diff - P.FOUNDATION_STEP) <= 1e-9)) return false;
      }
      return true;
    })();
    const stOrigin = res.ok && res.position;
    const sys = r.sent.filter((m) => m.t === 'chat' || m.t === 'chat:message' || m.t === 'system').map((m) => m.text || (m.message && m.message.text) || '').join('\n');
    const resMsg = res.message || '';
    check('real /basegen shed stepped-test on the synthetic hill (authoritative Room command): ok, terrainFit "stepped-levels", stamped world has 9 foundations on 2 half-wall lattice tops (baseY and baseY+1.5), 45 builds (12 roof half-wall parapets + 3 step walls) + 7 deployables (2 furnaces), adjacent diffs 0/1.5, reply reports stepped levels/step walls/door per region',
      res.ok === true && res.command === 'basegen' && res.terrainFit === 'stepped-levels' && stampedBp && stampedBp.levels && lev && sfs.length === 9 &&
      st.length === 2 && near(st[1] - st[0], P.FOUNDATION_STEP, 1e-6) && near(st[0], stOrigin.y, 1e-6) &&
      sfs.every((b) => {
        const k = lev[b.blueprintPartId], fit = P.foundationTerrainFit(b.d.poly, hill2);
        // The command stamps a per-foundation terrain skirt: bottom = the
        // densest local low - 0.6 (for low tiles on the hill that is shallower
        // than the blueprint's 1.5 m template skirt, which is fine: it still
        // reaches 0.6 m below the lowest ground under the slab).
        return Number.isInteger(k) && near(b.d.top, stOrigin.y + k * P.FOUNDATION_STEP, 1e-6) && near(b.d.maxY, b.d.top, 1e-6) &&
          fit.ok && near(b.d.bottom, fit.low - P.FOUNDATION_SINK, 1e-6) && near(b.d.minY, b.d.bottom, 1e-6) && b.d.bottom < fit.low && b.d.bottom < b.d.top;
      }) &&
      stamped.length === 45 && r.world.deployables.size === 7 && r.baseBlueprints.length === 1 && r.baseBlueprints[0].origin.baseY === stOrigin.y &&
      stamped.filter((b) => b.type === 'half_wall').length === 12 && stamped.filter((b) => ['wall', 'wall_window', 'wall_doorway'].includes(b.type)).length === 15 && stampedBp.parts.filter((p) => p.stepWall === true).length === 3 &&
      [...r.world.deployables.values()].filter((d) => d.type === 'furnace').length === 2 &&
      stamped.every((b) => r.sent.some((m) => m.t === 'build:add' && m.uid === b.uid)) && r.sent.filter((m) => m.t === 'deploy:add').length === 7 &&
      stAdjOk && /stepped across 2 half-wall levels/.test(resMsg) && /step walls/.test(resMsg) && /door into every level-region/.test(resMsg) &&
      blueprints.validateBlueprint(stampedBp).ok === true,
      { ok: res.ok, terrainFit: res.terrainFit, reason: res.reason, pos: stOrigin, tops: st, builds: stamped.length, deploys: r.world.deployables.size, msg: resMsg.slice(0, 260), sys: sys.slice(0, 120), adj: stAdjOk });
  } finally { terrain.sampleTerrain = origSample; }
}
function centroid(poly) { let x = 0, z = 0; for (const q of poly) { x += q[0]; z += q[1]; } return [x / poly.length, z / poly.length]; }

console.log('\n' + (fails ? fails + ' FAILURES ' : 'ALL PASS ') + (total - fails) + '/' + total);
process.exit(fails ? 1 : 0);
