'use strict';
// Dust client stage: Building piece mesh/detail/collider/floor construction plus commit/remove operations.
// Loaded in manifest order by client/boot.js as a classic script so stages share
// the same global lexical environment. See client/README.md before editing.
// ---- visual / collider / floor builders ------------------------------
// Builds every mesh, collider and floor region for a descriptor. When ghost
// is true the meshes use the ghost material and nothing is registered with
// the physics world (preview only).
function buildPieceInto(d, group, colliders, floors, ghost) {
  const t = d.type;
  const tier = normalizeTier(d.tier);
  // Physical collider/floor generation stays canonical and tier-independent:
  // run the original builder in a throwaway group for its physics only, then
  // swap in the tier's own high-detail visual builder on the real group.
  if (!ghost && tier !== 'wood') {
    const scratch = new THREE.Group();
    buildPieceInto(Object.assign({}, d, { tier: 'wood' }), scratch, colliders, floors, false);
    buildTierHighVisual(tier, d, group);
    return;
  }
  const addMesh = (geo, mat, sx, sy, sz, x, y, z, ry) => {
    const mesh = new THREE.Mesh(geo, ghost ? buildGhostMat : mat);
    mesh.userData.buildHigh = true;
    mesh.scale.set(sx, sy, sz);
    mesh.position.set(x, y, z);
    if (ry) mesh.rotation.y = ry;
    group.add(mesh);
    return mesh;
  };

  if (t === 'foundation_sq' || t === 'foundation_tri') {
    const h = d.top - d.bottom;
    const isWood = tier === 'wood';
    if (t === 'foundation_sq') {
      addMesh(unitBox, isWood ? buildMatTimber : buildMatStone, BUILD_CELL, h, BUILD_CELL, d.cx, (d.top + d.bottom) / 2, d.cz, d.yaw);
    } else {
      addMesh(TRI_GEO, isWood ? buildMatTimber : buildMatStone, 1, h, 1, d.x, d.bottom, d.z, -d.yaw);
    }
    if (!ghost) {
      const f = t === 'foundation_sq'
        ? { cx: d.cx, cz: d.cz, cs: Math.cos(d.yaw), sn: Math.sin(d.yaw), ox: 0, oz: 0, hx: BUILD_CELL / 2, hz: BUILD_CELL / 2, top: d.top }
        : { tri: d.poly, top: d.top };
      addFloor(f); floors.push(f);
      // The whole slab is solid, not just its top surface: the sides block
      // walking through it. stepAllow keeps a low edge step-upable instead of
      // turning a 30 cm ledge into an invisible wall.
      const sideCol = { y0: d.bottom, y1: d.top, stepAllow: STEP_OVER };
      if (t === 'foundation_sq') {
        const c = Object.assign({ t: 4, x: d.cx, z: d.cz, cs: Math.cos(d.yaw), sn: Math.sin(d.yaw), hx: BUILD_CELL / 2, hz: BUILD_CELL / 2 }, sideCol);
        addCollider(c); colliders.push(c);
      } else {
        // Carry the triangle centroid as x/z too: the collider grid uses it
        // (and falls back to the polygon centroid) so the three sides block.
        const c = Object.assign({ t: 5, poly: d.poly, x: d.x, z: d.z }, sideCol);
        addCollider(c); colliders.push(c);
      }
    }
    if (!ghost) {
      // Wood uses warm timber trim and boards; the stone detail below stays
      // available for any legacy/ghost call that explicitly uses this builder.
      const det = addBuildDetail(group, t === 'foundation_sq' ? d.cx : d.x, d.bottom, t === 'foundation_sq' ? d.cz : d.z, t === 'foundation_sq' ? d.yaw : -d.yaw);
      const h = d.top - d.bottom;
      const capMats = isWood
        ? [buildMatPlankL, buildMatPlank, buildMatPlankR, buildMatTimberL]
        : [buildMatStoneL, buildMatStone, buildMatStoneL, buildMatStoneD];
      const nailMat = isWood ? buildMatIronD : buildMatStoneD;
      if (t === 'foundation_sq') {
        for (let s = 0; s < 4; s++) {
          const sg = new THREE.Group(); sg.rotation.y = s * Math.PI / 2; det.add(sg);
          for (let i = 0; i < 4; i++) {
            bdBox(sg, 0.705, 0.175, 0.07, -1.11 + i * 0.74, h - 0.105, 1.502, capMats[(i + s) % 4]);
            bdRivet(sg, -1.11 + i * 0.74 + 0.27, h - 0.105, 1.539, 0.024, 0.024, 0.012, nailMat);
          }
        }
        if (isWood) {
          // Running timber boards across the whole top; the 12 mm relief is
          // visual only, so walking height remains the unchanged d.top.
          const gap = 0.015, w = (2.92 - gap * 4) / 5;
          const topMats = [buildMatPlankL, buildMatPlank, buildMatPlankR, buildMatPlank, buildMatPlankD];
          for (let i = 0; i < 5; i++) {
            const px = -1.46 + w / 2 + i * (w + gap);
            bdBox(det, w, 0.012, 2.92, px, h + 0.006, 0, topMats[i]);
            bdRivet(det, px, h + 0.015, -1.34, 0.028, 0.012, 0.028, buildMatBrassD);
            bdRivet(det, px, h + 0.015, 1.34, 0.028, 0.012, 0.028, buildMatBrassD);
          }
        } else {
          // Top paving grout joints (8 mm relief only, walkable as before).
          for (const u of [-0.75, 0, 0.75]) {
            bdBox(det, 0.03, 0.008, 2.88, u, h + 0.004, 0, buildMatMortar);
            bdBox(det, 2.88, 0.008, 0.03, 0, h + 0.004, u, buildMatMortar);
          }
        }
      } else {
        const pts = triLocalPoly(0);
        for (let k = 0; k < 3; k++) {
          const a = pts[k], b = pts[(k + 1) % 3], dx = b[0] - a[0], dz = b[1] - a[1];
          const midx = (a[0] + b[0]) / 2 * 0.9746, midz = (a[1] + b[1]) / 2 * 0.9746;
          bdBox(det, 2.90, 0.175, 0.07, midx, h - 0.105, midz, capMats[k], 0, Math.atan2(-dz, dx), 0);
          for (let j = 0; j < 3; j++) bdRivet(det, midx + (dx / 3) * (j - 1), h - 0.105, midz + (dz / 3) * (j - 1), 0.024, 0.024, 0.014, nailMat, Math.atan2(-dz, dx));
          const vx = pts[k][0], vz = pts[k][1];
          bdBox(det, TRI_R * 0.70, 0.008, 0.032, vx * 0.47, h + 0.004, vz * 0.47, isWood ? buildMatTimber : buildMatMortar, 0, Math.atan2(-vz, vx), 0);
        }
        if (isWood) {
          for (let k = 0; k < 3; k++) {
            const pts = triLocalPoly(0), a = pts[k], b = pts[(k + 1) % 3], dx = b[0] - a[0], dz = b[1] - a[1];
            const len = Math.hypot(dx, dz) * 0.58;
            bdBox(det, len, 0.010, 0.46, ((a[0] + b[0]) / 2) * 0.62, h + 0.005, ((a[1] + b[1]) / 2) * 0.62, k === 1 ? buildMatPlankL : buildMatPlank, 0, Math.atan2(-dz, dx), 0);
          }
        }
        bdRivet(det, 0, h + 0.012, 0, 0.11, 0.016, 0.11, isWood ? buildMatBrassD : buildMatStoneD);
      }
    }
    return;
  }

  if (IS_WALL(t)) {
    const yaw = d.yaw, cs = Math.cos(yaw), sn = Math.sin(yaw);
    const [mx, mz] = d.mid;
    const base = d.base, H = pieceHeight(t), top = d.base + H;
    const segs = [];
    if (t === 'wall' || t === 'half_wall') {
      segs.push({ lx: 0, y0: base, y1: top, hx: BUILD_CELL / 2, hz: WALL_T / 2, mat: buildMatPlank });
    } else if (t === 'wall_doorway') {
      const side = (BUILD_CELL - DOOR_W) / 2, sc = DOOR_W / 2 + side / 2;
      segs.push({ lx: -sc, y0: base, y1: top, hx: side / 2, hz: WALL_T / 2, mat: buildMatPlank });
      segs.push({ lx: sc, y0: base, y1: top, hx: side / 2, hz: WALL_T / 2, mat: buildMatPlank });
      segs.push({ lx: 0, y0: base + DOOR_H, y1: top, hx: DOOR_W / 2, hz: WALL_T / 2, mat: buildMatPlank });
    } else {
      const side = (BUILD_CELL - WIN_W) / 2, sc = WIN_W / 2 + side / 2;
      segs.push({ lx: -sc, y0: base, y1: top, hx: side / 2, hz: WALL_T / 2, mat: buildMatPlank });
      segs.push({ lx: sc, y0: base, y1: top, hx: side / 2, hz: WALL_T / 2, mat: buildMatPlank });
      segs.push({ lx: 0, y0: base, y1: base + WIN_SILL, hx: WIN_W / 2, hz: WALL_T / 2, mat: buildMatPlankD });
      segs.push({ lx: 0, y0: base + WIN_SILL + WIN_H, y1: top, hx: WIN_W / 2, hz: WALL_T / 2, mat: buildMatPlankD });
      segs.push({ lx: 0, y0: base + WIN_SILL, y1: base + WIN_SILL + WIN_H, hx: WIN_W / 2, hz: 0.03, mat: buildMatGlass, glass: true });
    }
    for (const s of segs) {
      const wx = mx + s.lx * cs, wz = mz - s.lx * sn;
      addMesh(unitBox, s.mat, s.hx * 2, s.y1 - s.y0, s.hz * 2, wx, (s.y0 + s.y1) / 2, wz, yaw);
      if (!ghost && !s.glass) {
        const c = { t: 4, x: wx, z: wz, cs, sn, hx: s.hx, hz: s.hz, y0: s.y0, y1: s.y1 };
        addCollider(c); colliders.push(c);
      }
    }
    if (!ghost) {
      // A narrow wall cap is a valid place to land/stand once the feet reach
      // its top. It is NOT a floor connection: only the top surface is
      // registered and playerGroundAt ignores it until the feet are near that
      // height, so it never grants a step up from the ground below.
      const wf = {
        cx: mx, cz: mz, cs, sn, ox: 0, oz: 0,
        hx: BUILD_CELL / 2 + WALL_TOP_MARGIN, hz: WALL_T / 2 + WALL_TOP_MARGIN, top,
      };
      addFloor(wf); floors.push(wf);
    }
    if (!ghost) {
      // Door-style panelling: alternating warm vertical boards inside a dark
      // timber frame with a diagonal brace and iron nail heads, all kept within
      // 16 mm of the structural face so ladders still sit flush on top.
      const det = addBuildDetail(group, mx, base, mz, yaw);
      const boardMats = [buildMatPlank, buildMatPlankL, buildMatPlankR, buildMatPlankD];
      const zc = 0.129, zf = 0.132;
      for (const side of [1, -1]) {
        const z = side * zc;
        if (t === 'half_wall') {
          // Waist-high board panel: alternating planks between a heavy sill
          // rail, a mid rail and a capped top rail, with a diagonal brace.
          bdBoardPanel(det, -1.474, 1.474, 0.14, 1.36, z, boardMats, 6);
          bdBox(det, 3.0, 0.18, 0.018, 0, 0.105, side * zf, buildMatTimber);
          bdBox(det, 3.0, 0.12, 0.018, 0, 0.76, side * 0.1315, buildMatTimberL);
          bdBox(det, 3.0, 0.17, 0.018, 0, 1.405, side * zf, buildMatTimber);
          const ang = Math.atan2(0.96, 2.3), L = Math.hypot(2.3, 0.96);
          bdBox(det, L, 0.095, 0.016, 0, 0.76, side * 0.131, buildMatTimberL, 0, 0, side > 0 ? ang : -ang);
          const dy = Math.sin(ang) * L / 2 * 0.92, dx = Math.cos(ang) * L / 2 * 0.92;
          for (const sgn of [-1, 1]) bdRivet(det, sgn * dx, 0.76 + side * sgn * dy, side * 0.139, 0.036, 0.036, 0.011, buildMatIronD);
          for (const sx of [-1, 1]) bdRivet(det, sx * 1.36, 1.41, side * 0.139, 0.032, 0.032, 0.011, buildMatBrassD);
        } else if (t === 'wall') {
          bdBoardPanel(det, -1.474, 1.474, 0.14, 2.88, z, boardMats, 6);
          bdBox(det, 3.0, 0.18, 0.018, 0, 2.895, side * zf, buildMatTimber);
          bdBox(det, 3.0, 0.18, 0.018, 0, 0.105, side * zf, buildMatTimber);
          const ang = Math.atan2(2.50, 2.72), L = Math.hypot(2.72, 2.50);
          bdBox(det, L, 0.115, 0.016, 0, 1.45, side * 0.1315, buildMatTimberL, 0, 0, side > 0 ? ang : -ang);
          const dy = Math.sin(ang) * L / 2 * 0.94, dx = Math.cos(ang) * L / 2 * 0.94;
          for (const sgn of [-1, 1]) bdRivet(det, sgn * dx, 1.45 + side * sgn * dy, side * 0.139, 0.036, 0.036, 0.011, buildMatIronD);
        } else if (t === 'wall_window') {
          bdBoardPanel(det, -1.472, -0.632, 0.14, 2.88, z, boardMats, 2);
          bdBoardPanel(det, 0.632, 1.472, 0.14, 2.88, z, boardMats, 2);
          bdBoardPanel(det, -0.592, 0.592, 0.14, 0.995, z, boardMats, 3);
          bdBoardPanel(det, -0.592, 0.592, 2.215, 2.88, z, boardMats, 3);
          bdBox(det, 3.0, 0.18, 0.018, 0, 2.895, side * zf, buildMatTimber);
          bdBox(det, 3.0, 0.18, 0.018, 0, 0.105, side * zf, buildMatTimber);
          const zt = side * 0.133;
          // chunky timber window casing with lighter bevel beads
          bdBox(det, 1.52, 0.11, 0.022, 0, 1.005, zt, buildMatTimberL);
          bdBox(det, 1.52, 0.12, 0.022, 0, 2.2, zt, buildMatTimber);
          bdBox(det, 0.115, 1.32, 0.022, -0.6025, 1.60, zt, buildMatTimber);
          bdBox(det, 0.115, 1.32, 0.022, 0.6025, 1.60, zt, buildMatTimber);
          bdBox(det, 1.12, 0.035, 0.012, 0, 1.075, side * 0.138, buildMatPlankL);
          bdBox(det, 1.12, 0.035, 0.012, 0, 2.125, side * 0.138, buildMatPlankL);
          // leaded cross mullions dividing the pane into four lights
          bdBox(det, 0.06, 1.10, 0.022, 0, 1.60, side * 0.134, buildMatTimberL);
          bdBox(det, 1.10, 0.060, 0.022, 0, 1.60, side * 0.134, buildMatTimberL);
          for (const sx of [-1, 1]) for (const y of [1.03, 2.16]) bdRivet(det, sx * 0.64, y, side * 0.139, 0.032, 0.032, 0.010, buildMatBrassD);
        } else {
          bdBoardPanel(det, -1.472, -0.782, 0.14, 2.88, z, boardMats, 2);
          bdBoardPanel(det, 0.782, 1.472, 0.14, 2.88, z, boardMats, 2);
          bdBoardPanel(det, -0.742, 0.742, 2.235, 2.88, z, boardMats, 3);
          bdBox(det, 3.0, 0.18, 0.018, 0, 2.895, side * zf, buildMatTimber);
          bdBox(det, 3.0, 0.18, 0.018, 0, 0.105, side * zf, buildMatTimber);
          const zt = side * 0.133;
          // heavy timber casing sits just outside the 1.5 m clear opening
          bdBox(det, 0.145, 2.16, 0.022, -0.823, 1.08, zt, buildMatTimber);
          bdBox(det, 0.145, 2.16, 0.022, 0.823, 1.08, zt, buildMatTimber);
          bdBox(det, 1.80, 0.165, 0.022, 0, 2.1825, zt, buildMatTimber);
          bdBox(det, 1.93, 0.065, 0.022, 0, 2.295, zt, buildMatTimberL);
          bdBox(det, 0.04, 2.08, 0.012, -0.773, 1.06, side * 0.138, buildMatPlankL);
          bdBox(det, 0.04, 2.08, 0.012, 0.773, 1.06, side * 0.138, buildMatPlankL);
          bdBox(det, 0.14, 0.11, 0.014, 0, 2.185, side * 0.137, buildMatBrassD);
          for (const sx of [-1, 1]) for (const sy of [0.22, 0.90, 1.48]) bdRivet(det, sx * 0.824, sy, side * 0.139, 0.036, 0.036, 0.010, buildMatIronD);
          bdBox(det, 1.50, 0.035, 0.29, 0, 0.018, 0, buildMatStoneD);
        }
      }
    }
    return;
  }

  if (t === 'floor_sq' || t === 'floor_tri') {
    if (t === 'floor_sq') {
      addMesh(unitBox, buildMatPlank, BUILD_CELL, FLOOR_T, BUILD_CELL, d.cx, d.top - FLOOR_T / 2, d.cz, d.yaw);
    } else {
      addMesh(TRI_GEO, buildMatPlank, 1, FLOOR_T, 1, d.x, d.top - FLOOR_T, d.z, -d.yaw);
    }
    if (!ghost) {
      const f = t === 'floor_sq'
        ? { cx: d.cx, cz: d.cz, cs: Math.cos(d.yaw), sn: Math.sin(d.yaw), ox: 0, oz: 0, hx: BUILD_CELL / 2, hz: BUILD_CELL / 2, top: d.top }
        : { tri: d.poly, top: d.top };
      addFloor(f); floors.push(f);
      // The slab collides too: its edges stop a body approaching from below
      // or from the side. stepAllow marks the top lip as a walkable step: a
      // player on the last stair treads (feet within STEP_OVER of the slab
      // top) must be allowed to step up onto the connected floor instead of
      // being pushed back by the slab's side collider.
      const y0 = d.top - FLOOR_T, y1 = d.top - 0.01;
      const slabCol = { y0, y1, stepAllow: STEP_OVER };
      if (t === 'floor_sq') {
        const c = { t: 4, x: d.cx, z: d.cz, cs: Math.cos(d.yaw), sn: Math.sin(d.yaw), hx: BUILD_CELL / 2, hz: BUILD_CELL / 2, ...slabCol };
        addCollider(c); colliders.push(c);
      } else {
        const c = { t: 5, poly: d.poly, x: d.x, z: d.z, ...slabCol };
        addCollider(c); colliders.push(c);
      }
    }
    if (!ghost) {
      // Plank floor: six alternating boards over the slab, timber fascia around
      // the edges with iron nail heads, and exposed joists underneath.
      const det = addBuildDetail(group, t === 'floor_sq' ? d.cx : d.x, d.top, t === 'floor_sq' ? d.cz : d.z, t === 'floor_sq' ? d.yaw : -d.yaw);
      if (t === 'floor_sq') {
        const mats = [buildMatPlankL, buildMatPlank, buildMatPlankR, buildMatPlankL, buildMatPlank, buildMatPlankD];
        const w = 0.472, gap = 0.015;
        for (let i = 0; i < 6; i++) bdBox(det, w, 0.012, 2.94, -(5 * (w + gap)) / 2 + i * (w + gap), 0.005, 0, mats[i]);
        for (const s of [-1, 1]) {
          bdBox(det, 3.06, 0.11, 0.06, 0, -0.055, s * 1.49, buildMatTimber);
          bdBox(det, 0.06, 0.11, 3.06, s * 1.49, -0.055, 0, buildMatTimber);
          for (const u of [-1.12, -0.37, 0.37, 1.12]) bdRivet(det, u, -0.055, s * 1.523, 0.027, 0.027, 0.012, buildMatIronD);
          for (const u of [-1.12, -0.37, 0.37, 1.12]) bdRivet(det, s * 1.523, -0.055, u, 0.012, 0.027, 0.027, buildMatIronD);
          // brass corner caps tie the fascia rails together
          for (const v of [-1, 1]) bdBox(det, 0.10, 0.075, 0.10, s * 1.46, -0.055, v * 1.46, buildMatBrassD);
        }
        for (const u of [-1.08, 0, 1.08]) bdBox(det, 0.12, 0.10, 3.0, u, -0.246, 0, buildMatTimber);
      } else {
        const inset = new THREE.Mesh(TRI_GEO, buildMatPlankL);
        inset.scale.set(0.84, 0.012, 0.84); inset.position.set(0, -0.004, 0); inset.userData.buildDetail = true; det.add(inset);
        const innerPanel = new THREE.Mesh(TRI_GEO, buildMatPlankR);
        innerPanel.scale.set(0.58, 0.015, 0.58); innerPanel.position.set(0, -0.003, 0); innerPanel.userData.buildDetail = true; det.add(innerPanel);
        bdRivet(det, 0, 0.015, 0, 0.095, 0.022, 0.095, buildMatBrassD);
        const pts = triLocalPoly(0);
        for (let k = 0; k < 3; k++) {
          const a = pts[k], b = pts[(k + 1) % 3], dx = b[0] - a[0], dz = b[1] - a[1], ry = Math.atan2(-dz, dx);
          bdBox(det, 2.90, 0.022, 0.115, ((a[0] + b[0]) / 2) * 0.974, 0.004, ((a[1] + b[1]) / 2) * 0.974, buildMatTimber, 0, ry, 0);
          bdBox(det, 2.70, 0.10, 0.095, ((a[0] + b[0]) / 2) * 0.93, -0.246, ((a[1] + b[1]) / 2) * 0.93, buildMatTimberL, 0, ry, 0);
          bdRivet(det, a[0] * 0.88, 0.012, a[1] * 0.88, 0.065, 0.018, 0.065, buildMatBrassD);
          bdRivet(det, a[0] * 0.5046, 0.014, a[1] * 0.5046, 0.034, 0.014, 0.034, buildMatIronD);
        }
      }
    }
    return;
  }

  if (t === 'l_stairs' || t === 'u_stairs') {
    // Plank-and-rail ladder: thin treads carried on two inclined stringer
    // rails per flight over an open gap underneath, plus the landing slab —
    // the old solid box from the seat up to each tread is gone.
    const RAIL_T = 0.14, RAIL_H = 0.16, TREAD_T = 0.09;
    for (const tr of d.treads) {
      const cs = Math.cos(tr.yaw), sn = Math.sin(tr.yaw);
      addMesh(unitBox, buildMatPlank, ST_W, TREAD_T, d.tread, tr.x, tr.top - TREAD_T / 2, tr.z, tr.yaw);
      if (!ghost) {
        const f = { cx: tr.x, cz: tr.z, cs, sn, ox: 0, oz: 0, hx: ST_W / 2, hz: d.tread / 2, top: tr.top, ladder: true };
        addFloor(f); floors.push(f);
        // The rung is a real slab too: its sides stop anyone walking into the
        // staircase at this height. stepAllow lets a climber rise onto the
        // next tread exactly as the walking-surface snap already does.
        // The walking body is 0.6 m wide, wider than a 0.167 m tread, so while
        // centred on one rung its footprint also overlaps up to four higher
        // rungs ahead. Allow those as steps too; the ground snap still only
        // lifts the feet onto a rung once its top is within STEP_OVER.
        const c = { t: 4, x: tr.x, z: tr.z, cs, sn, hx: ST_W / 2, hz: d.tread / 2,
          y0: tr.top - TREAD_T, y1: tr.top, stepAllow: Math.max(STEP_OVER, 4.5 * d.rise), hr: 0.05 };
        addCollider(c); colliders.push(c);
      }
    }
    if (d.land) {
      const cs = Math.cos(d.land.yaw), sn = Math.sin(d.land.yaw);
      addMesh(unitBox, buildMatPlankD, d.land.hx * 2, 0.08, d.land.hz * 2,
              d.land.x, d.land.top - 0.04, d.land.z, d.land.yaw);
      if (!ghost) {
        const f = { cx: d.land.x, cz: d.land.z, cs, sn, ox: 0, oz: 0, hx: d.land.hx, hz: d.land.hz, top: d.land.top, ladder: true };
        addFloor(f); floors.push(f);
        const c = { t: 4, x: d.land.x, z: d.land.z, cs, sn, hx: d.land.hx, hz: d.land.hz,
          y0: d.land.top - 0.08, y1: d.land.top, stepAllow: STEP_OVER, hr: 0.05 };
        addCollider(c); colliders.push(c);
      }
    }
    // Two stringers per flight, one under each side of the treads, tops a hair
    // above the tread faces so the ladder reads like the reference ladders.
    for (const fl of d.flights) {
      const slope = Math.atan2(fl.y1 - fl.y0, fl.len);
      const cs = Math.cos(fl.yaw), sn = Math.sin(fl.yaw);
      const midx = fl.x + sn * fl.len / 2, midz = fl.z + cs * fl.len / 2;
      const midy = (fl.y0 + fl.y1) / 2 + 0.12 - (RAIL_H / 2) * Math.cos(slope);
      for (const side of [-1, 1]) {
        const off = side * (ST_W / 2 - RAIL_T / 2);
        const mesh = addMesh(unitBox, buildMatPlankD, RAIL_T, RAIL_H, fl.len,
          midx + cs * off, midy, midz - sn * off, fl.yaw);
        mesh.rotation.order = 'YXZ';
        mesh.rotation.x = -slope;
        // The inclined stringers are visible hand-rails only. They deliberately
        // have no collision record: a climber on an L/U stair must be able to
        // walk straight off the open side (and step off the end) into a fall
        // instead of being fenced in by an invisible-to-jump rail hitbox.
      }
    }
    if (!ghost) {
      // Ladder-stair joinery: every rung gets a lighter inset wearing board and
      // brass end caps, the landing gets a board inlay with brass corner caps,
      // and each inclined handrail gets a pale top bead with rivets.
      const det = addBuildDetail(group, 0, 0, 0, 0);
      let ti = 0;
      for (const tr of d.treads) {
        const cs = Math.cos(tr.yaw), sn = Math.sin(tr.yaw);
        bdBox(det, ST_W - 0.12, 0.012, d.tread * 0.62, tr.x, tr.top + 0.004, tr.z, ti % 2 ? buildMatPlankL : buildMatPlank, 0, tr.yaw, 0);
        for (const side of [-1, 1]) {
          const ox = cs * side * (ST_W / 2 - 0.085), oz = -sn * side * (ST_W / 2 - 0.085);
          bdRivet(det, tr.x + ox, tr.top + 0.012, tr.z + oz, 0.036, 0.014, 0.036, buildMatBrassD, tr.yaw);
        }
        ti++;
      }
      if (d.land) {
        const L = d.land, cs = Math.cos(L.yaw), sn = Math.sin(L.yaw), n = 3, gap = 0.012;
        const w = (L.hx * 2 - gap * (n - 1)) / n;
        for (let i = 0; i < n; i++) {
          const lx = -L.hx + w / 2 + i * (w + gap);
          bdBox(det, w, 0.012, L.hz * 2 * 0.92, L.x + lx * cs, L.top + 0.004, L.z - lx * sn, i % 2 ? buildMatPlankL : buildMatPlankR, 0, L.yaw, 0);
        }
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          const lx = sx * (L.hx - 0.10), lz = sz * (L.hz - 0.10);
          bdRivet(det, L.x + lx * cs + lz * sn, L.top + 0.012, L.z - lx * sn + lz * cs, 0.045, 0.018, 0.045, buildMatBrassD, L.yaw);
        }
      }
      for (const fl of d.flights) {
        const slope = Math.atan2(fl.y1 - fl.y0, fl.len), cs = Math.cos(fl.yaw), sn = Math.sin(fl.yaw);
        const midx = fl.x + sn * fl.len / 2, midz = fl.z + cs * fl.len / 2;
        const midy = (fl.y0 + fl.y1) / 2 + 0.12 - (RAIL_H / 2) * Math.cos(slope);
        for (const side of [-1, 1]) {
          const off = side * (ST_W / 2 - RAIL_T / 2);
          const rg = new THREE.Group();
          rg.position.set(midx + cs * off, midy, midz - sn * off);
          rg.rotation.order = 'YXZ'; rg.rotation.x = -slope; rg.rotation.y = fl.yaw;
          det.add(rg);
          bdBox(rg, RAIL_T + 0.012, 0.032, fl.len * 0.985, 0, RAIL_H / 2 + 0.004, 0, buildMatTimberL);
          for (const u of [-0.34, 0, 0.34]) bdRivet(rg, 0, RAIL_H / 2 + 0.024, u * fl.len, 0.03, 0.012, 0.03, buildMatBrassD);
        }
      }
    }
    return;
  }

  if (t === 'stairs') {
    // Treads are oriented boxes: each top is a walking surface, and every
    // step edge differs by one riser (<= ST_RISE_MAX) so the flight stays
    // walkable.
    const commonBottom = d.terrainFoot - 0.3;
    for (const tr of d.treads) {
      const h = tr.top - commonBottom;
      if (h <= 0) continue;
      const cs = Math.cos(tr.yaw), sn = Math.sin(tr.yaw);
      addMesh(unitBox, buildMatPlank, ST_W, h, ST_TREAD, tr.x, (commonBottom + tr.top) / 2, tr.z, tr.yaw);
      if (!ghost) {
        const f = { cx: tr.x, cz: tr.z, cs, sn, ox: 0, oz: 0, hx: ST_W / 2, hz: ST_TREAD / 2, top: tr.top };
        addFloor(f); floors.push(f);
      }
    }
    if (d.land) {
      const padH = d.land.top - commonBottom;
      if (padH > 0) {
        const cs = Math.cos(d.land.yaw), sn = Math.sin(d.land.yaw);
        addMesh(unitBox, buildMatPlankD, ST_W, padH, ST_W, d.land.x, (commonBottom + d.land.top) / 2, d.land.z, d.land.yaw);
        if (!ghost) {
          const f = { cx: d.land.x, cz: d.land.z, cs, sn, ox: d.land.ox, oz: d.land.oz, hx: d.land.hx, hz: d.land.hz, top: d.land.top };
          addFloor(f); floors.push(f);
        }
      }
    }
    if (!ghost) {
      // Solid straight stair: every tread receives a pale inset wearing board
      // framed by two dark timber side nosings with iron studs; the landing is
      // finished with boards, a timber border and brass corner caps.
      const det = addBuildDetail(group, 0, 0, 0, 0);
      let ti = 0;
      for (const tr of d.treads) {
        if (tr.top - commonBottom <= 0) continue;
        const cs = Math.cos(tr.yaw), sn = Math.sin(tr.yaw);
        bdBox(det, ST_W - 0.15, 0.014, ST_TREAD * 0.60, tr.x, tr.top + 0.004, tr.z, ti % 2 ? buildMatPlankL : buildMatPlankR, 0, tr.yaw, 0);
        for (const side of [-1, 1]) {
          const off = side * (ST_W / 2 - 0.035);
          const px = tr.x + cs * off, pz = tr.z - sn * off;
          bdBox(det, 0.068, 0.042, ST_TREAD + 0.024, px, tr.top - 0.012, pz, buildMatTimber, 0, tr.yaw, 0);
          bdRivet(det, px, tr.top + 0.012, pz, 0.032, 0.016, 0.032, buildMatIronD, tr.yaw);
        }
        // Dressed riser boards, dark corner posts and framed side panels turn
        // the old plain solid blocks into panelled joinery.
        const fx = Math.sin(tr.yaw), fz = Math.cos(tr.yaw); // local +Z in world
        const rx = tr.x + fx * (ST_TREAD / 2 + 0.008), rz = tr.z + fz * (ST_TREAD / 2 + 0.008);
        bdBox(det, ST_W - 0.17, 0.29, 0.014, rx, tr.top - 0.163, rz, ti % 2 ? buildMatPlankL : buildMatPlankR, 0, tr.yaw, 0);
        bdBox(det, ST_W - 0.17, 0.035, 0.018, rx, tr.top - 0.043, rz + 0, buildMatTimberL, 0, tr.yaw, 0);
        for (const side of [-1, 1]) {
          const off = side * (ST_W / 2 - 0.055);
          const px2 = tr.x + cs * off + fx * (ST_TREAD / 2 + 0.009), pz2 = tr.z - sn * off + fz * (ST_TREAD / 2 + 0.009);
          bdBox(det, 0.090, 0.30, 0.022, px2, tr.top - 0.165, pz2, buildMatTimber, 0, tr.yaw, 0);
          bdRivet(det, px2, tr.top - 0.13, pz2, 0.028, 0.028, 0.014, buildMatBrassD, tr.yaw);
          // side panel on each outer flank, sized to the visible rise above terrain
          const H = tr.top - d.terrainFoot - 0.07;
          if (H > 0.08) {
            const offS = side * (ST_W / 2 + 0.008);
            const sx = tr.x + cs * offS, sz = tr.z - sn * offS;
            bdBox(det, 0.014, H, ST_TREAD - 0.075, sx, tr.top - 0.035 - H / 2, sz, ti % 2 ? buildMatPlankR : buildMatPlankL, 0, tr.yaw, 0);
            bdRivet(det, sx + cs * side * 0.010, tr.top - 0.085, sz - sn * side * 0.010, 0.014, 0.032, 0.032, buildMatIronD);
            bdRivet(det, sx + cs * side * 0.010, tr.top - 0.035 - H + 0.035, sz - sn * side * 0.010, 0.014, 0.028, 0.028, buildMatBrassD);
          }
        }
        ti++;
      }
      if (d.land && d.land.top - commonBottom > 0) {
        const L = d.land, cs = Math.cos(L.yaw), sn = Math.sin(L.yaw);
        const n = 3, gap = 0.014, w = (ST_W - 0.15 - gap * (n - 1)) / n;
        for (let i = 0; i < n; i++) {
          const lx = -(ST_W - 0.15) / 2 + w / 2 + i * (w + gap);
          bdBox(det, w, 0.014, ST_W - 0.17, L.x + lx * cs, L.top + 0.004, L.z - lx * sn, i % 2 ? buildMatPlankL : buildMatPlankR, 0, L.yaw, 0);
        }
        for (const s of [-1, 1]) {
          bdBox(det, ST_W + 0.02, 0.036, 0.07, L.x + sn * s * (ST_W / 2 - 0.012), L.top + 0.00, L.z + cs * s * (ST_W / 2 - 0.012), buildMatTimber, 0, L.yaw, 0);
          bdBox(det, 0.07, 0.036, ST_W + 0.02, L.x + cs * s * (ST_W / 2 - 0.012), L.top + 0.00, L.z - sn * s * (ST_W / 2 - 0.012), buildMatTimber, 0, L.yaw, 0);
        }
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
          const lx = sx * (ST_W / 2 - 0.09), lz = sz * (ST_W / 2 - 0.09);
          bdRivet(det, L.x + lx * cs + lz * sn, L.top + 0.022, L.z - lx * sn + lz * cs, 0.045, 0.018, 0.045, buildMatBrassD, L.yaw);
        }
      }
    }
    return;
  }
}

// ============================================================================
// Tier high-detail visual builders (Stone / Metal / High Quality Metal).
// Each tier builds its own base material family AND its own geometry: masonry
// courses and flagstones, riveted plates/frames, polished panels with gold/pale
// trim. Collision/floors are never built here — buildPieceInto runs the
// canonical physical builder first and only then selects one of these.
// ============================================================================
function tierMesh(group, geo, mat, sx, sy, sz, x, y, z, ry) {
  const mesh = new THREE.Mesh(geo, mat);
  mesh.scale.set(sx, sy, sz); mesh.position.set(x, y, z);
  if (ry) mesh.rotation.y = ry;
  mesh.userData.buildHigh = true;
  group.add(mesh);
  return mesh;
}
// Fill a rectangular face bay with individual raised blocks (relief > 0)
// separated by visible mortar/plate gaps. Local x runs along the bay.
function tierBrickPanel(parent, x0, x1, y0, y1, z, rows, cols, gap, mats, thick = 0.032) {
  rows = Math.max(1, rows | 0); cols = Math.max(1, cols | 0);
  const w = ((x1 - x0) - gap * (cols - 1)) / cols;
  const h = ((y1 - y0) - gap * (rows - 1)) / rows;
  if (!(w > 0) || !(h > 0)) return;
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const mat = mats[(r + c * 2) % mats.length];
    bdBox(parent, w, h, thick, x0 + w / 2 + c * (w + gap), y0 + h / 2 + r * (h + gap), z, mat);
  }
}
function tierRivetRow(parent, x0, x1, n, y, z, size, mat) {
  for (let i = 0; i < n; i++) bdRivet(parent, x0 + (i + 0.5) * ((x1 - x0) / n), y, z, size, size, size * 0.55, mat);
}
function tierPanelFrame(parent, x0, x1, y0, y1, z, t, mat) {
  bdBox(parent, x1 - x0, t, 0.028, (x0 + x1) / 2, y1 - t / 2, z, mat);
  bdBox(parent, x1 - x0, t, 0.028, (x0 + x1) / 2, y0 + t / 2, z, mat);
  bdBox(parent, t, y1 - y0, 0.028, x0 + t / 2, (y0 + y1) / 2, z, mat);
  bdBox(parent, t, y1 - y0, 0.028, x1 - t / 2, (y0 + y1) / 2, z, mat);
}
function tierTriTri(det, scale, y, thick, mat) {
  const m = new THREE.Mesh(TRI_GEO, mat);
  m.scale.set(scale, thick, scale); m.position.set(0, y, 0);
  m.userData.buildDetail = true; m.userData.buildHigh = true; det.add(m); return m;
}
function tierTriEdgeBox(det, a, b, inset, y, h, d, mat, zOut = 0) {
  const mx = ((a[0] + b[0]) / 2) * inset, mz = ((a[1] + b[1]) / 2) * inset;
  const nx = (b[1] - a[1]), nz = -(b[0] - a[0]); // outward for CCW triLocalPoly? sign only used for small offset
  return bdBox(det, Math.hypot(b[0] - a[0], b[1] - a[1]) * inset, h, d, mx + nx * zOut, y, mz + nz * zOut, mat, 0, Math.atan2(-(b[1] - a[1]), b[0] - a[0]), 0);
}

// ---- Stone: masonry blocks, deep mortar joints, flagstone paving ----------
function buildStoneHighVisual(d, group) {
  const t = d.type;
  const box = (mat, w, h, dep, x, y, z, ry) => tierMesh(group, unitBox, mat, w, h, dep, x, y, z, ry);
  if (t === 'foundation_sq' || t === 'foundation_tri') {
    const h = d.top - d.bottom;
    if (t === 'foundation_sq') box(buildMatStone, BUILD_CELL, h, BUILD_CELL, d.cx, (d.top + d.bottom) / 2, d.cz, d.yaw);
    else tierMesh(group, TRI_GEO, buildMatStone, 1, h, 1, d.x, d.bottom, d.z, -d.yaw);
    const det = addBuildDetail(group, t === 'foundation_sq' ? d.cx : d.x, d.bottom, t === 'foundation_sq' ? d.cz : d.z, t === 'foundation_sq' ? d.yaw : -d.yaw);
    if (t === 'foundation_sq') {
      const rows = Math.max(2, Math.round((h - 0.12) / 0.56));
      for (let s = 0; s < 4; s++) {
        const sg = new THREE.Group(); sg.rotation.y = s * Math.PI / 2; det.add(sg);
        tierBrickPanel(sg, -1.32, 1.32, 0.05, h - 0.07, 1.508, rows, 4, 0.03, [buildMatBlockL, buildMatBlock, buildMatBlockD], 0.044);
        for (const sx of [-1, 1]) for (let k = 0; k < 4; k++)
          bdBox(sg, 0.32, Math.max(0.16, (h - 0.1) / 4 - 0.028), 0.06, sx * 1.43, 0.055 + (k + 0.5) * ((h - 0.1) / 4), 1.512, k % 2 ? buildMatBlockL : buildMatBlockD);
        bdBox(sg, 2.88, 0.075, 0.07, 0, h - 0.035, 1.508, buildMatBlockD);
      }
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
        bdBox(det, 0.955, 0.024, 0.955, -0.985 + i * 0.985 + (j % 2 ? 0.025 : -0.025), h + 0.004, -0.985 + j * 0.985,
          (i + j) % 3 === 0 ? buildMatBlockD : (i + j) % 3 === 1 ? buildMatBlock : buildMatBlockL);
      for (const s of [-1, 1]) {
        bdBox(det, 2.985, 0.036, 0.075, 0, h - 0.038, s * 1.485, buildMatBlockD);
        bdBox(det, 0.075, 0.036, 2.985, s * 1.485, h - 0.038, 0, buildMatBlockD);
      }
    } else {
      const pts = triLocalPoly(0);
      const rows = Math.max(2, Math.round((h - 0.12) / 0.56));
      for (let k = 0; k < 3; k++) {
        const a = pts[k], b = pts[(k + 1) % 3], dx = b[0] - a[0], dz = b[1] - a[1];
        const eg = new THREE.Group(); eg.position.set((a[0] + b[0]) / 2, 0, (a[1] + b[1]) / 2); eg.rotation.y = Math.atan2(-dz, dx); det.add(eg);
        tierBrickPanel(eg, -1.26, 1.26, 0.05, h - 0.07, 0.010, rows, 3, 0.03, [buildMatBlockL, buildMatBlockD], 0.05);
        bdBox(eg, 0.26, Math.max(0.2, (h - 0.1) / 2 - 0.03), 0.07, -1.44, 0.06 + (h - 0.1) / 4, 0.014, buildMatBlockD);
        bdBox(eg, 0.30, Math.max(0.2, (h - 0.1) / 2 - 0.03), 0.07, 1.44, 0.06 + (h - 0.1) * 3 / 4, 0.014, buildMatBlockL);
      }
      for (let k = 0; k < 3; k++) {
        const a = pts[k], b = pts[(k + 1) % 3];
        bdBox(det, Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.925, 0.036, 0.085, ((a[0] + b[0]) / 2) * 0.965, h - 0.036, ((a[1] + b[1]) / 2) * 0.965, buildMatBlockD, 0, Math.atan2(-(b[1] - a[1]), b[0] - a[0]), 0);
      }
      tierTriTri(det, 0.78, h + 0.006, 0.022, buildMatBlockL);
      tierTriTri(det, 0.50, h + 0.010, 0.020, buildMatBlock);
      tierTriTri(det, 0.24, h + 0.014, 0.020, buildMatBlockD);
      for (let k = 0; k < 3; k++) { const a = pts[k]; bdRivet(det, a[0] * 0.72, h + 0.02, a[1] * 0.72, 0.075, 0.018, 0.075, buildMatBlockD); }
    }
    return;
  }
  if (IS_WALL(t)) {
    const yaw = d.yaw, cs = Math.cos(yaw), sn = Math.sin(yaw), base = d.base;
    const [mx, mz] = d.mid, H = pieceHeight(t);
    if (t === 'wall' || t === 'half_wall') box(buildMatStone, BUILD_CELL, H, WALL_T, mx, base + H / 2, mz, yaw);
    else if (t === 'wall_doorway') {
      const side = (BUILD_CELL - DOOR_W) / 2, sc = DOOR_W / 2 + side / 2;
      for (const lx of [-sc, sc]) box(buildMatStone, side, WALL_H, WALL_T, mx + lx * cs, base + WALL_H / 2, mz - lx * sn, yaw);
      box(buildMatStone, DOOR_W, WALL_H - DOOR_H, WALL_T, mx, base + DOOR_H + (WALL_H - DOOR_H) / 2, mz, yaw);
    } else {
      const side = (BUILD_CELL - WIN_W) / 2, sc = WIN_W / 2 + side / 2;
      for (const lx of [-sc, sc]) box(buildMatStone, side, WALL_H, WALL_T, mx + lx * cs, base + WALL_H / 2, mz - lx * sn, yaw);
      box(buildMatStone, WIN_W, WIN_SILL, WALL_T, mx, base + WIN_SILL / 2, mz, yaw);
      box(buildMatStone, WIN_W, WALL_H - WIN_SILL - WIN_H, WALL_T, mx, base + WALL_H - (WALL_H - WIN_SILL - WIN_H) / 2, mz, yaw);
      box(buildMatGlass, WIN_W, WIN_H, 0.06, mx, base + WIN_SILL + WIN_H / 2, mz, yaw);
    }
    const det = addBuildDetail(group, mx, base, mz, yaw);
    for (const side of [1, -1]) {
      const z = side * 0.143;
      const regions = [];
      if (t === 'wall') regions.push([-1.47, 1.47, 0.05, 2.93, 5, 4]);
      else if (t === 'half_wall') regions.push([-1.47, 1.47, 0.05, H - 0.07, 3, 4]);
      else if (t === 'wall_doorway') regions.push([-1.47, -0.79, 0.05, 2.93, 5, 1], [0.79, 1.47, 0.05, 2.93, 5, 1], [-0.75, 0.75, 2.26, 2.93, 1, 2]);
      else regions.push([-1.47, -0.64, 0.05, 2.93, 5, 1], [0.64, 1.47, 0.05, 2.93, 5, 1], [-0.60, 0.60, 0.05, 1.0, 2, 1], [-0.60, 0.60, 2.22, 2.93, 1, 1]);
      for (const [x0, x1, y0, y1, rows, cols] of regions)
        tierBrickPanel(det, x0, x1, y0, y1, z, rows, cols, 0.028, [buildMatBlockL, buildMatBlock, buildMatBlockD], 0.038);
      // Stone capstones on top and a dark plinth course along the base.
      if (t === 'wall') { bdBox(det, 3.0, 0.12, 0.05, 0, 2.94, z, buildMatBlockD); bdBox(det, 3.0, 0.14, 0.05, 0, 0.07, z, buildMatBlockD); }
      if (t === 'half_wall') { bdBox(det, 3.0, 0.12, 0.05, 0, H - 0.06, z, buildMatBlockD); bdBox(det, 3.0, 0.14, 0.05, 0, 0.07, z, buildMatBlockD); }
      if (t === 'wall_window') {
        tierPanelFrame(det, -0.63, 0.63, 0.98, 2.23, side * 0.15, 0.12, buildMatBlockL);
        bdBox(det, 1.5, 0.11, 0.14, 0, 0.965, z, buildMatBlockD);
        bdBox(det, 1.5, 0.1, 0.14, 0, 2.245, z, buildMatBlockD);
      }
      if (t === 'wall_doorway') {
        bdBox(det, 0.17, 2.2, 0.14, -0.82, 1.1, z, buildMatBlockL);
        bdBox(det, 0.17, 2.2, 0.14, 0.82, 1.1, z, buildMatBlockL);
        bdBox(det, 1.9, 0.18, 0.14, 0, 2.205, z, buildMatBlockL);
        bdBox(det, 0.5, 0.2, 0.16, 0, 2.35, side * 0.15, buildMatBlockD);
      }
    }
    bdBox(det, 3.02, 0.045, WALL_T + 0.06, 0, H - 0.015, 0, buildMatBlockD);
    return;
  }
  if (t === 'floor_sq' || t === 'floor_tri') {
    if (t === 'floor_sq') box(buildMatStone, BUILD_CELL, FLOOR_T, BUILD_CELL, d.cx, d.top - FLOOR_T / 2, d.cz, d.yaw);
    else tierMesh(group, TRI_GEO, buildMatStone, 1, FLOOR_T, 1, d.x, d.top - FLOOR_T, d.z, -d.yaw);
    const det = addBuildDetail(group, t === 'floor_sq' ? d.cx : d.x, d.top, t === 'floor_sq' ? d.cz : d.z, t === 'floor_sq' ? d.yaw : -d.yaw);
    if (t === 'floor_sq') {
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
        bdBox(det, 0.96, 0.022, 0.96, -0.985 + i * 0.985 + (j % 2 ? 0.022 : -0.022), 0.005, -0.985 + j * 0.985,
          (i + j) % 3 === 0 ? buildMatBlockL : (i + j) % 3 === 1 ? buildMatBlock : buildMatBlockD);
      for (const s of [-1, 1]) {
        bdBox(det, 3.03, 0.085, 0.08, 0, -0.045, s * 1.49, buildMatBlockD);
        bdBox(det, 0.08, 0.085, 3.03, s * 1.49, -0.045, 0, buildMatBlockD);
      }
      for (const u of [-1.05, 0, 1.05]) bdBox(det, 0.17, 0.07, 2.94, u, -0.245, 0, buildMatBlockD);
    } else {
      tierTriTri(det, 0.88, 0.002, 0.020, buildMatBlock);
      tierTriTri(det, 0.66, 0.007, 0.020, buildMatBlockL);
      tierTriTri(det, 0.44, 0.011, 0.020, buildMatBlock);
      tierTriTri(det, 0.21, 0.015, 0.020, buildMatBlockD);
      const pts = triLocalPoly(0);
      for (let k = 0; k < 3; k++) {
        const a = pts[k], b = pts[(k + 1) % 3], dx = b[0] - a[0], dz = b[1] - a[1];
        bdBox(det, Math.hypot(dx, dz) * 0.985, 0.022, 0.10, ((a[0] + b[0]) / 2) * 0.993, 0.004, ((a[1] + b[1]) / 2) * 0.993, buildMatBlockL, 0, Math.atan2(-dz, dx), 0);
        bdBox(det, 2.84, 0.085, 0.10, ((a[0] + b[0]) / 2) * 0.92, -0.08, ((a[1] + b[1]) / 2) * 0.92, buildMatBlockD, 0, Math.atan2(-dz, dx), 0);
        bdRivet(det, a[0] * 0.86, 0.012, a[1] * 0.86, 0.075, 0.018, 0.075, buildMatBlockD);
      }
    }
    return;
  }
  if (t === 'stairs') {
    const commonBottom = d.terrainFoot - 0.3;
    for (const tr of d.treads) {
      const h = tr.top - commonBottom; if (h <= 0) continue;
      box(buildMatStone, ST_W, h, ST_TREAD, tr.x, (commonBottom + tr.top) / 2, tr.z, tr.yaw);
    }
    if (d.land) { const padH = d.land.top - commonBottom; if (padH > 0) box(buildMatStone, ST_W, padH, ST_W, d.land.x, (commonBottom + d.land.top) / 2, d.land.z, d.land.yaw); }
    const det = addBuildDetail(group, 0, 0, 0, 0);
    let ti = 0;
    for (const tr of d.treads) {
      if (tr.top - commonBottom <= 0) continue;
      const cs = Math.cos(tr.yaw), sn = Math.sin(tr.yaw);
      const fx = Math.sin(tr.yaw), fz = Math.cos(tr.yaw);
      bdBox(det, ST_W - 0.08, 0.026, ST_TREAD * 0.86, tr.x, tr.top + 0.006, tr.z, ti % 2 ? buildMatBlockL : buildMatBlock, 0, tr.yaw, 0);
      bdBox(det, ST_W - 0.05, 0.20, 0.032, tr.x + fx * (ST_TREAD / 2 + 0.008), tr.top - 0.13, tr.z + fz * (ST_TREAD / 2 + 0.008), buildMatBlockD, 0, tr.yaw, 0);
      for (const side of [-1, 1]) {
        const px = tr.x + cs * side * (ST_W / 2 - 0.045), pz = tr.z - sn * side * (ST_W / 2 - 0.045);
        bdBox(det, 0.08, 0.11, ST_TREAD + 0.03, px, tr.top - 0.03, pz, ti % 2 ? buildMatBlockD : buildMatBlock, 0, tr.yaw, 0);
      }
      ti++;
    }
    if (d.land && d.land.top - commonBottom > 0) {
      const L = d.land;
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++)
        bdBox(det, ST_W / 2 - 0.03, 0.024, ST_W / 2 - 0.03, L.x - ST_W / 4 + i * (ST_W / 2) + 0.0, L.top + 0.007, L.z - ST_W / 4 + j * (ST_W / 2), (i + j) % 2 ? buildMatBlockL : buildMatBlock);
      bdBox(det, ST_W + 0.04, 0.06, 0.08, L.x, L.top - 0.02, L.z + ST_W / 2 - 0.02, buildMatBlockD);
      bdBox(det, ST_W + 0.04, 0.06, 0.08, L.x, L.top - 0.02, L.z - ST_W / 2 + 0.02, buildMatBlockD);
    }
    return;
  }
  if (t === 'l_stairs' || t === 'u_stairs') {
    const RAIL_T = 0.14, RAIL_H = 0.16, TREAD_T = 0.09;
    for (const tr of d.treads) tierMesh(group, unitBox, buildMatStone, ST_W, TREAD_T, d.tread, tr.x, tr.top - TREAD_T / 2, tr.z, tr.yaw);
    if (d.land) tierMesh(group, unitBox, buildMatStone, d.land.hx * 2, 0.08, d.land.hz * 2, d.land.x, d.land.top - 0.04, d.land.z, d.land.yaw);
    for (const fl of d.flights) {
      const slope = Math.atan2(fl.y1 - fl.y0, fl.len), cs = Math.cos(fl.yaw), sn = Math.sin(fl.yaw);
      const midx = fl.x + sn * fl.len / 2, midz = fl.z + cs * fl.len / 2, midy = (fl.y0 + fl.y1) / 2 + 0.12 - (RAIL_H / 2) * Math.cos(slope);
      for (const side of [-1, 1]) {
        const off = side * (ST_W / 2 - RAIL_T / 2);
        const m = tierMesh(group, unitBox, buildMatBlockD, RAIL_T, RAIL_H, fl.len, midx + cs * off, midy, midz - sn * off, 0);
        m.rotation.order = 'YXZ'; m.rotation.y = fl.yaw; m.rotation.x = -slope;
      }
    }
    const det = addBuildDetail(group, 0, 0, 0, 0);
    let ti = 0;
    for (const tr of d.treads) {
      const cs = Math.cos(tr.yaw), sn = Math.sin(tr.yaw);
      bdBox(det, ST_W - 0.08, 0.026, d.tread * 0.72, tr.x, tr.top + 0.006, tr.z, ti % 2 ? buildMatBlockL : buildMatBlock, 0, tr.yaw, 0);
      for (const side of [-1, 1]) {
        const ox = cs * side * (ST_W / 2 - 0.075), oz = -sn * side * (ST_W / 2 - 0.075);
        bdBox(det, 0.09, 0.04, d.tread * 0.8, tr.x + ox, tr.top + 0.014, tr.z + oz, buildMatBlockD, 0, tr.yaw, 0);
      }
      ti++;
    }
    if (d.land) {
      const L = d.land, cs = Math.cos(L.yaw), sn = Math.sin(L.yaw), n = 3, gap = 0.025;
      const w = (L.hx * 2 - gap * (n - 1)) / n;
      for (let i = 0; i < n; i++) {
        const lx = -L.hx + w / 2 + i * (w + gap);
        bdBox(det, w, 0.026, L.hz * 2 * 0.86, L.x + lx * cs, L.top + 0.006, L.z - lx * sn, i % 2 ? buildMatBlockL : buildMatBlock, 0, L.yaw, 0);
      }
    }
    for (const fl of d.flights) {
      const slope = Math.atan2(fl.y1 - fl.y0, fl.len), cs = Math.cos(fl.yaw), sn = Math.sin(fl.yaw);
      const midx = fl.x + sn * fl.len / 2, midz = fl.z + cs * fl.len / 2, midy = (fl.y0 + fl.y1) / 2 + 0.12 - (RAIL_H / 2) * Math.cos(slope);
      for (const side of [-1, 1]) {
        const off = side * (ST_W / 2 - RAIL_T / 2);
        const rg = new THREE.Group(); rg.position.set(midx + cs * off, midy, midz - sn * off); rg.rotation.order = 'YXZ'; rg.rotation.x = -slope; rg.rotation.y = fl.yaw; det.add(rg);
        bdBox(rg, RAIL_T + 0.024, 0.036, fl.len * 0.98, 0, RAIL_H / 2 + 0.008, 0, buildMatBlockL);
        for (const u of [-0.32, 0, 0.32]) bdBox(rg, 0.11, 0.05, 0.2, 0, RAIL_H / 2 + 0.034, u * fl.len, buildMatBlockD);
      }
    }
    return;
  }
}

// ---- Metal: riveted steel plates, angle-iron frames, gusset corners ------
function buildMetalHighVisual(d, group) {
  const t = d.type;
  const box = (mat, w, h, dep, x, y, z, ry) => tierMesh(group, unitBox, mat, w, h, dep, x, y, z, ry);
  if (t === 'foundation_sq' || t === 'foundation_tri') {
    const h = d.top - d.bottom;
    if (t === 'foundation_sq') box(buildMatSteelD, BUILD_CELL, h, BUILD_CELL, d.cx, (d.top + d.bottom) / 2, d.cz, d.yaw);
    else tierMesh(group, TRI_GEO, buildMatSteelD, 1, h, 1, d.x, d.bottom, d.z, -d.yaw);
    const det = addBuildDetail(group, t === 'foundation_sq' ? d.cx : d.x, d.bottom, t === 'foundation_sq' ? d.cz : d.z, t === 'foundation_sq' ? d.yaw : -d.yaw);
    if (t === 'foundation_sq') {
      for (let s = 0; s < 4; s++) {
        const sg = new THREE.Group(); sg.rotation.y = s * Math.PI / 2; det.add(sg);
        for (const sx of [-1, 1]) {
          const cx0 = sx * 0.735;
          bdBox(sg, 1.43, h - 0.16, 0.05, cx0, h / 2 + 0.01, 1.508, sx > 0 ? buildMatSteel : buildMatSteelL);
          bdBox(sg, 1.38, 0.05, 0.03, cx0, 0.09, 1.542, buildMatSteelTrim); bdBox(sg, 1.38, 0.05, 0.03, cx0, h - 0.06, 1.542, buildMatSteelTrim);
          for (const rx of [-0.62, 0, 0.62]) for (const ry of [0.18, h - 0.16]) bdRivet(sg, cx0 + rx, ry, 1.545, 0.052, 0.052, 0.03, buildMatSteelTrim);
          // L-shaped gusset plate at the top/bottom corner.
          bdBox(sg, 0.28, 0.34, 0.026, sx * 1.34, 0.25, 1.545, buildMatSteelL);
          bdBox(sg, 0.34, 0.28, 0.026, sx * 1.44, 0.25, 1.55, buildMatSteel);
        }
        bdBox(sg, 3.0, 0.14, 0.04, 0, h * 0.5 + 0.01, 1.548, buildMatSteelTrim);
        for (const rx of [-1.2, -0.72, 0, 0.72, 1.2]) bdRivet(sg, rx, h * 0.5 + 0.01, 1.572, 0.06, 0.06, 0.034, buildMatSteelD);
      }
      // Top deck: inset tread plates with raised diamond seams and rivet rows.
      bdBox(det, 3.0, 0.045, 0.16, 0, h + 0.014, 1.42, buildMatSteelTrim); bdBox(det, 3.0, 0.045, 0.16, 0, h + 0.014, -1.42, buildMatSteelTrim);
      bdBox(det, 0.16, 0.045, 3.0, 1.42, h + 0.014, 0, buildMatSteelTrim); bdBox(det, 0.16, 0.045, 3.0, -1.42, h + 0.014, 0, buildMatSteelTrim);
      for (const u of [-0.47, 0.47]) { bdBox(det, 0.06, 0.022, 2.62, u, h + 0.026, 0, buildMatSteelD); bdBox(det, 2.62, 0.022, 0.06, 0, h + 0.026, u, buildMatSteelD); }
      bdBox(det, 0.62, 0.03, 0.62, 0, h + 0.03, 0, buildMatSteelL);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) bdRivet(det, sx * 0.25, h + 0.05, sz * 0.25, 0.06, 0.03, 0.06, buildMatSteelTrim);
      tierRivetRow(det, -1.25, 1.25, 6, h + 0.03, 1.28, 0.05, buildMatSteelL); tierRivetRow(det, -1.25, 1.25, 6, h + 0.03, -1.28, 0.05, buildMatSteelL);
    } else {
      const pts = triLocalPoly(0);
      for (let k = 0; k < 3; k++) {
        const a = pts[k], b = pts[(k + 1) % 3], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
        const eg = new THREE.Group(); eg.position.set((a[0] + b[0]) / 2, 0, (a[1] + b[1]) / 2); eg.rotation.y = Math.atan2(-dz, dx); det.add(eg);
        bdBox(eg, len * 0.8, h - 0.2, 0.055, 0, h / 2, 0.008, k % 2 ? buildMatSteel : buildMatSteelL);
        bdBox(eg, len * 0.82, 0.11, 0.04, 0, 0.12, 0.045, buildMatSteelTrim); bdBox(eg, len * 0.82, 0.11, 0.04, 0, h - 0.12, 0.045, buildMatSteelTrim);
        for (const u of [-0.32, 0, 0.32]) { bdRivet(eg, u * len, 0.12, 0.072, 0.06, 0.06, 0.03, buildMatSteelD); bdRivet(eg, u * Math.min(1, len / 2.9), h - 0.12, 0.072, 0.06, 0.06, 0.03, buildMatSteelD); }
        bdRivet(eg, len * 0.32, h / 2, 0.045, 0.06, 0.06, 0.03, buildMatSteelTrim); bdRivet(eg, -len * 0.32, h / 2, 0.045, 0.06, 0.06, 0.03, buildMatSteelTrim);
      }
      tierTriTri(det, 0.90, h + 0.014, 0.035, buildMatSteel);
      tierTriTri(det, 0.63, h + 0.034, 0.03, buildMatSteelL);
      tierTriTri(det, 0.35, h + 0.052, 0.03, buildMatSteelTrim);
      tierTriTri(det, 0.17, h + 0.068, 0.03, buildMatSteelD);
      for (let k = 0; k < 3; k++) { const a = pts[k]; bdRivet(det, a[0] * 0.80, h + 0.045, a[1] * 0.80, 0.075, 0.035, 0.075, buildMatSteelTrim); }
    }
    return;
  }
  if (IS_WALL(t)) {
    const yaw = d.yaw, cs = Math.cos(yaw), sn = Math.sin(yaw), base = d.base, [mx, mz] = d.mid, H = pieceHeight(t);
    if (t === 'wall' || t === 'half_wall') box(buildMatSteelD, BUILD_CELL, H, WALL_T, mx, base + H / 2, mz, yaw);
    else if (t === 'wall_doorway') {
      const side = (BUILD_CELL - DOOR_W) / 2, sc = DOOR_W / 2 + side / 2;
      for (const lx of [-sc, sc]) box(buildMatSteelD, side, WALL_H, WALL_T, mx + lx * cs, base + WALL_H / 2, mz - lx * sn, yaw);
      box(buildMatSteelD, DOOR_W, WALL_H - DOOR_H, WALL_T, mx, base + DOOR_H + (WALL_H - DOOR_H) / 2, mz, yaw);
    } else {
      const side = (BUILD_CELL - WIN_W) / 2, sc = WIN_W / 2 + side / 2;
      for (const lx of [-sc, sc]) box(buildMatSteelD, side, WALL_H, WALL_T, mx + lx * cs, base + WALL_H / 2, mz - lx * sn, yaw);
      box(buildMatSteelD, WIN_W, WIN_SILL, WALL_T, mx, base + WIN_SILL / 2, mz, yaw);
      box(buildMatSteelD, WIN_W, WALL_H - WIN_SILL - WIN_H, WALL_T, mx, base + WALL_H - (WALL_H - WIN_SILL - WIN_H) / 2, mz, yaw);
      box(buildMatGlass, WIN_W, WIN_H, 0.06, mx, base + WIN_SILL + WIN_H / 2, mz, yaw);
    }
    const det = addBuildDetail(group, mx, base, mz, yaw);
    for (const side of [1, -1]) {
      const z = side * 0.14;
      const plate = (x0, x1, y0, y1, rows, cols) => {
        const gap = 0.035, w = ((x1 - x0) - gap * (cols - 1)) / cols, h = ((y1 - y0) - gap * (rows - 1)) / rows;
        for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
          const px = x0 + w / 2 + c * (w + gap), py = y0 + h / 2 + r * (h + gap);
          bdBox(det, w, h, 0.045, px, py, z, (r + c) % 2 ? buildMatSteel : buildMatSteelL);
          for (const ax of [-1, 1]) for (const ay of [-1, 1]) bdRivet(det, px + ax * (w / 2 - 0.075), py + ay * (h / 2 - 0.075), z + side * 0.03, 0.047, 0.047, 0.03, buildMatSteelTrim);
        }
      };
      if (t === 'wall') plate(-1.45, 1.45, 0.15, 2.85, 3, 2);
      else if (t === 'half_wall') plate(-1.45, 1.45, 0.15, H - 0.15, 2, 2);
      else if (t === 'wall_window') { plate(-1.45, -0.66, 0.15, 2.85, 3, 1); plate(0.66, 1.45, 0.15, 2.85, 3, 1); plate(-0.61, 0.61, 0.15, 0.95, 1, 1); plate(-0.61, 0.61, 2.25, 2.85, 1, 1); }
      else { plate(-1.45, -0.81, 0.15, 2.85, 3, 1); plate(0.81, 1.45, 0.15, 2.85, 3, 1); plate(-0.78, 0.78, 2.3, 2.85, 1, 2); }
      bdBox(det, 3.0, 0.14, 0.05, 0, 0.07, z, buildMatSteelTrim); bdBox(det, 3.0, 0.14, 0.05, 0, H - 0.07, z, buildMatSteelTrim);
      for (const rx of [-1.15, -0.38, 0.38, 1.15]) { bdRivet(det, rx, 0.07, z + side * 0.036, 0.052, 0.052, 0.03, buildMatSteelD); bdRivet(det, rx, H - 0.07, z + side * 0.036, 0.052, 0.052, 0.03, buildMatSteelD); }
      if (t === 'half_wall') {
        // Mid strap rail across the riveted plates ties the half-height panel.
        bdBox(det, 3.0, 0.11, 0.06, 0, H * 0.5, z, buildMatSteelTrim);
        for (const rx of [-1.15, -0.38, 0.38, 1.15]) bdRivet(det, rx, H * 0.5, z + side * 0.04, 0.05, 0.05, 0.03, buildMatSteelD);
      }
      if (t === 'wall_window') tierPanelFrame(det, -0.66, 0.66, 0.96, 2.26, z + side * 0.035, 0.13, buildMatSteelTrim);
      if (t === 'wall_doorway') {
        bdBox(det, 0.17, 2.14, 0.07, -0.82, 1.07, z, buildMatSteelTrim); bdBox(det, 0.17, 2.14, 0.07, 0.82, 1.07, z, buildMatSteelTrim);
        bdBox(det, 1.82, 0.19, 0.07, 0, 2.185, z, buildMatSteelTrim);
        for (const sx of [-1, 1]) for (const sy of [0.2, 1.05, 1.95]) bdRivet(det, sx * 0.82, sy, z + side * 0.046, 0.055, 0.055, 0.03, buildMatSteelD);
      }
    }
    bdBox(det, 3.04, 0.08, WALL_T + 0.06, 0, H - 0.015, 0, buildMatSteelTrim);
    return;
  }
  if (t === 'floor_sq' || t === 'floor_tri') {
    if (t === 'floor_sq') box(buildMatSteelD, BUILD_CELL, FLOOR_T, BUILD_CELL, d.cx, d.top - FLOOR_T / 2, d.cz, d.yaw);
    else tierMesh(group, TRI_GEO, buildMatSteelD, 1, FLOOR_T, 1, d.x, d.top - FLOOR_T, d.z, -d.yaw);
    const det = addBuildDetail(group, t === 'floor_sq' ? d.cx : d.x, d.top, t === 'floor_sq' ? d.cz : d.z, t === 'floor_sq' ? d.yaw : -d.yaw);
    if (t === 'floor_sq') {
      for (const u of [-0.74, 0, 0.74]) for (const v of [-0.74, 0, 0.74]) {
        const idx = Math.round((u + 0.74) / 0.74), idz = Math.round((v + 0.74) / 0.74);
        bdBox(det, 0.70, 0.045, 0.70, u, 0.018, v, (idx + idz) % 2 ? buildMatSteel : buildMatSteelL);
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) bdRivet(det, u + sx * 0.28, 0.044, v + sz * 0.28, 0.044, 0.026, 0.044, buildMatSteelTrim);
      }
      for (const s of [-1, 1]) {
        bdBox(det, 3.05, 0.12, 0.1, 0, -0.07, s * 1.48, buildMatSteelTrim);
        bdBox(det, 0.1, 0.12, 3.05, s * 1.48, -0.07, 0, buildMatSteelTrim);
      }
      for (const u of [-1.05, 0, 1.05]) bdBox(det, 0.16, 0.11, 2.88, u, -0.245, 0, buildMatSteelD);
    } else {
      tierTriTri(det, 0.90, 0.012, 0.035, buildMatSteel);
      tierTriTri(det, 0.70, 0.032, 0.03, buildMatSteelL);
      tierTriTri(det, 0.48, 0.048, 0.03, buildMatSteel);
      tierTriTri(det, 0.26, 0.064, 0.03, buildMatSteelTrim);
      tierTriTri(det, 0.11, 0.078, 0.03, buildMatSteelD);
      const pts = triLocalPoly(0);
      for (let k = 0; k < 3; k++) {
        const a = pts[k], b = pts[(k + 1) % 3], dx = b[0] - a[0], dz = b[1] - a[1];
        bdBox(det, Math.hypot(dx, dz) * 0.96, 0.09, 0.11, ((a[0] + b[0]) / 2) * 0.972, -0.03, ((a[1] + b[1]) / 2) * 0.972, buildMatSteelTrim, 0, Math.atan2(-dz, dx), 0);
        bdRivet(det, a[0] * 0.86, 0.055, a[1] * 0.86, 0.068, 0.03, 0.068, buildMatSteelD);
      }
    }
    return;
  }
  if (t === 'stairs') {
    const commonBottom = d.terrainFoot - 0.3;
    for (const tr of d.treads) { const h = tr.top - commonBottom; if (h > 0) box(buildMatSteelD, ST_W, h, ST_TREAD, tr.x, (commonBottom + tr.top) / 2, tr.z, tr.yaw); }
    if (d.land) { const padH = d.land.top - commonBottom; if (padH > 0) box(buildMatSteelD, ST_W, padH, ST_W, d.land.x, (commonBottom + d.land.top) / 2, d.land.z, d.land.yaw); }
    const det = addBuildDetail(group, 0, 0, 0, 0);
    let ti = 0;
    for (const tr of d.treads) {
      if (tr.top - commonBottom <= 0) continue;
      const cs = Math.cos(tr.yaw), sn = Math.sin(tr.yaw), fx = Math.sin(tr.yaw), fz = Math.cos(tr.yaw);
      bdBox(det, ST_W - 0.06, 0.035, ST_TREAD * 0.9, tr.x, tr.top + 0.012, tr.z, ti % 2 ? buildMatSteel : buildMatSteelL, 0, tr.yaw, 0);
      bdBox(det, ST_W - 0.04, 0.26, 0.035, tr.x + fx * (ST_TREAD / 2 + 0.012), tr.top - 0.16, tr.z + fz * (ST_TREAD / 2 + 0.012), buildMatSteelTrim, 0, tr.yaw, 0);
      for (const side of [-1, 1]) {
        const px = tr.x + cs * side * (ST_W / 2 - 0.075), pz = tr.z - sn * side * (ST_W / 2 - 0.075);
        bdRivet(det, px, tr.top + 0.036, pz, 0.045, 0.028, 0.045, buildMatSteelD, tr.yaw);
      }
      ti++;
    }
    if (d.land && d.land.top - commonBottom > 0) {
      const L = d.land;
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
        const px = L.x - ST_W / 4 + i * (ST_W / 2), pz = L.z - ST_W / 4 + j * (ST_W / 2);
        bdBox(det, ST_W / 2 - 0.035, 0.035, ST_W / 2 - 0.035, px, L.top + 0.014, pz, (i + j) % 2 ? buildMatSteel : buildMatSteelL);
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) bdRivet(det, px + sx * 0.24, L.top + 0.036, pz + sz * 0.24, 0.04, 0.026, 0.04, buildMatSteelTrim);
      }
      bdBox(det, ST_W + 0.06, 0.1, 0.09, L.x, L.top - 0.03, L.z + ST_W / 2 - 0.02, buildMatSteelTrim);
      bdBox(det, ST_W + 0.06, 0.1, 0.09, L.x, L.top - 0.03, L.z - ST_W / 2 + 0.02, buildMatSteelTrim);
    }
    return;
  }
  if (t === 'l_stairs' || t === 'u_stairs') {
    const RAIL_T = 0.14, RAIL_H = 0.16, TREAD_T = 0.09;
    for (const tr of d.treads) tierMesh(group, unitBox, buildMatSteelD, ST_W, TREAD_T, d.tread, tr.x, tr.top - TREAD_T / 2, tr.z, tr.yaw);
    if (d.land) tierMesh(group, unitBox, buildMatSteelD, d.land.hx * 2, 0.08, d.land.hz * 2, d.land.x, d.land.top - 0.04, d.land.z, d.land.yaw);
    for (const fl of d.flights) {
      const slope = Math.atan2(fl.y1 - fl.y0, fl.len), cs = Math.cos(fl.yaw), sn = Math.sin(fl.yaw);
      const midx = fl.x + sn * fl.len / 2, midz = fl.z + cs * fl.len / 2, midy = (fl.y0 + fl.y1) / 2 + 0.12 - (RAIL_H / 2) * Math.cos(slope);
      for (const side of [-1, 1]) {
        const off = side * (ST_W / 2 - RAIL_T / 2);
        const m = tierMesh(group, unitBox, buildMatSteelTrim, RAIL_T, RAIL_H, fl.len, midx + cs * off, midy, midz - sn * off, 0);
        m.rotation.order = 'YXZ'; m.rotation.y = fl.yaw; m.rotation.x = -slope;
      }
    }
    const det = addBuildDetail(group, 0, 0, 0, 0);
    let ti = 0;
    for (const tr of d.treads) {
      const cs = Math.cos(tr.yaw), sn = Math.sin(tr.yaw);
      bdBox(det, ST_W - 0.07, 0.035, d.tread * 0.78, tr.x, tr.top + 0.012, tr.z, ti % 2 ? buildMatSteel : buildMatSteelL, 0, tr.yaw, 0);
      for (const side of [-1, 1]) {
        const ox = cs * side * (ST_W / 2 - 0.07), oz = -sn * side * (ST_W / 2 - 0.07);
        bdRivet(det, tr.x + ox, tr.top + 0.036, tr.z + oz, 0.043, 0.026, 0.043, buildMatSteelD, tr.yaw);
      }
      ti++;
    }
    if (d.land) {
      const L = d.land, cs = Math.cos(L.yaw), sn = Math.sin(L.yaw), n = 3, gap = 0.035;
      const w = (L.hx * 2 - gap * (n - 1)) / n;
      for (let i = 0; i < n; i++) {
        const lx = -L.hx + w / 2 + i * (w + gap);
        bdBox(det, w, 0.035, L.hz * 2 * 0.86, L.x + lx * cs, L.top + 0.014, L.z - lx * sn, i % 2 ? buildMatSteel : buildMatSteelL, 0, L.yaw, 0);
        for (const zz of [-L.hz + 0.12, L.hz - 0.12]) bdRivet(det, L.x + lx * cs + zz * sn, L.top + 0.036, L.z - lx * sn + zz * cs, 0.043, 0.026, 0.043, buildMatSteelTrim, L.yaw);
      }
    }
    for (const fl of d.flights) {
      const slope = Math.atan2(fl.y1 - fl.y0, fl.len), cs = Math.cos(fl.yaw), sn = Math.sin(fl.yaw);
      const midx = fl.x + sn * fl.len / 2, midz = fl.z + cs * fl.len / 2, midy = (fl.y0 + fl.y1) / 2 + 0.12 - (RAIL_H / 2) * Math.cos(slope);
      for (const side of [-1, 1]) {
        const off = side * (ST_W / 2 - RAIL_T / 2);
        const rg = new THREE.Group(); rg.position.set(midx + cs * off, midy, midz - sn * off); rg.rotation.order = 'YXZ'; rg.rotation.x = -slope; rg.rotation.y = fl.yaw; det.add(rg);
        bdBox(rg, RAIL_T + 0.02, 0.036, fl.len * 0.98, 0, RAIL_H / 2 + 0.006, 0, buildMatSteelL);
        for (const u of [-0.34, 0, 0.34]) bdRivet(rg, 0, RAIL_H / 2 + 0.03, u * fl.len, 0.05, 0.034, 0.05, buildMatSteelD);
      }
    }
    return;
  }
}

// ---- High Quality Metal: polished dark panels, pale bevels, gold trim -----
function buildHqHighVisual(d, group) {
  const t = d.type;
  const box = (mat, w, h, dep, x, y, z, ry) => tierMesh(group, unitBox, mat, w, h, dep, x, y, z, ry);
  const frame = (det, x0, x1, y0, y1, z, mat, thick = 0.05) => tierPanelFrame(det, x0, x1, y0, y1, z, thick, mat);
  if (t === 'foundation_sq' || t === 'foundation_tri') {
    const h = d.top - d.bottom;
    if (t === 'foundation_sq') box(buildMatHqD, BUILD_CELL, h, BUILD_CELL, d.cx, (d.top + d.bottom) / 2, d.cz, d.yaw);
    else tierMesh(group, TRI_GEO, buildMatHqD, 1, h, 1, d.x, d.bottom, d.z, -d.yaw);
    const det = addBuildDetail(group, t === 'foundation_sq' ? d.cx : d.x, d.bottom, t === 'foundation_sq' ? d.cz : d.z, t === 'foundation_sq' ? d.yaw : -d.yaw);
    if (t === 'foundation_sq') {
      for (let s = 0; s < 4; s++) {
        const sg = new THREE.Group(); sg.rotation.y = s * Math.PI / 2; det.add(sg);
        bdBox(sg, 3.0, h - 0.12, 0.05, 0, h / 2, 1.508, buildMatHq);
        frame(sg, -1.44, 1.44, 0.1, h - 0.1, 1.535, buildMatHqL, 0.055);
        bdBox(sg, 2.1, 0.05, 0.03, 0, h * 0.5, 1.552, buildMatHqGold);
        const diamond = bdBox(sg, 0.42, 0.42, 0.03, 0, h * 0.5, 1.556, buildMatHqL, 0, 0, Math.PI / 4);
        bdRivet(sg, -1.36, 0.2, 1.55, 0.06, 0.06, 0.034, buildMatHqGold); bdRivet(sg, 1.36, 0.2, 1.55, 0.06, 0.06, 0.034, buildMatHqGold);
        bdRivet(sg, -1.36, h - 0.2, 1.55, 0.06, 0.06, 0.034, buildMatHqGold); bdRivet(sg, 1.36, h - 0.2, 1.55, 0.06, 0.06, 0.034, buildMatHqGold);
        for (const sx of [-1, 1]) { bdBox(sg, 0.09, h - 0.08, 0.07, sx * 1.46, h / 2, 1.52, buildMatHqGold); }
      }
      bdBox(det, 2.72, 0.045, 2.72, 0, h + 0.016, 0, buildMatHqL);
      frame(det, -1.42, 1.42, -1.42, 1.42, h + 0.042, buildMatHqD, 0.13);
      const dia = bdBox(det, 1.25, 0.03, 1.25, 0, h + 0.05, 0, buildMatHqD, 0, Math.PI / 4, 0);
      const dia2 = bdBox(det, 0.72, 0.03, 0.72, 0, h + 0.058, 0, buildMatHqGold, 0, Math.PI / 4, 0);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) bdRivet(det, sx * 1.3, h + 0.055, sz * 1.3, 0.09, 0.035, 0.09, buildMatHqGold);
    } else {
      const pts = triLocalPoly(0);
      for (let k = 0; k < 3; k++) {
        const a = pts[k], b = pts[(k + 1) % 3], dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
        const eg = new THREE.Group(); eg.position.set((a[0] + b[0]) / 2, 0, (a[1] + b[1]) / 2); eg.rotation.y = Math.atan2(-dz, dx); det.add(eg);
        bdBox(eg, len * 0.9, h - 0.12, 0.055, 0, h / 2, 0.008, k % 2 ? buildMatHq : buildMatHqD);
        bdBox(eg, len * 0.78, 0.06, 0.03, 0, 0.17, 0.044, buildMatHqL); bdBox(eg, len * 0.78, 0.06, 0.03, 0, h - 0.17, 0.044, buildMatHqL);
        bdBox(eg, len * 0.78, 0.035, 0.03, 0, h / 2, 0.044, buildMatHqGold);
        const dg = bdBox(eg, 0.32, 0.32, 0.03, 0, h / 2, 0.05, buildMatHqL, 0, 0, Math.PI / 4);
        bdRivet(eg, 0, 0.09, 0.035, 0.065, 0.065, 0.04, buildMatHqGold); bdRivet(eg, 0, h - 0.09, 0.035, 0.065, 0.065, 0.04, buildMatHqGold);
      }
      tierTriTri(det, 0.9, h + 0.014, 0.035, buildMatHq);
      tierTriTri(det, 0.70, h + 0.032, 0.03, buildMatHqL);
      tierTriTri(det, 0.46, h + 0.048, 0.03, buildMatHqD);
      tierTriTri(det, 0.26, h + 0.064, 0.03, buildMatHqGold);
      tierTriTri(det, 0.1, h + 0.078, 0.03, buildMatHqL);
      for (let k = 0; k < 3; k++) { const a = pts[k]; bdRivet(det, a[0] * 0.8, h + 0.04, a[1] * 0.8, 0.075, 0.03, 0.075, buildMatHqGold); }
    }
    return;
  }
  if (IS_WALL(t)) {
    const yaw = d.yaw, cs = Math.cos(yaw), sn = Math.sin(yaw), base = d.base, [mx, mz] = d.mid, H = pieceHeight(t);
    if (t === 'wall' || t === 'half_wall') box(buildMatHqD, BUILD_CELL, H, WALL_T, mx, base + H / 2, mz, yaw);
    else if (t === 'wall_doorway') {
      const side = (BUILD_CELL - DOOR_W) / 2, sc = DOOR_W / 2 + side / 2;
      for (const lx of [-sc, sc]) box(buildMatHqD, side, WALL_H, WALL_T, mx + lx * cs, base + WALL_H / 2, mz - lx * sn, yaw);
      box(buildMatHqD, DOOR_W, WALL_H - DOOR_H, WALL_T, mx, base + DOOR_H + (WALL_H - DOOR_H) / 2, mz, yaw);
    } else {
      const side = (BUILD_CELL - WIN_W) / 2, sc = WIN_W / 2 + side / 2;
      for (const lx of [-sc, sc]) box(buildMatHqD, side, WALL_H, WALL_T, mx + lx * cs, base + WALL_H / 2, mz - lx * sn, yaw);
      box(buildMatHqD, WIN_W, WIN_SILL, WALL_T, mx, base + WIN_SILL / 2, mz, yaw);
      box(buildMatHqD, WIN_W, WALL_H - WIN_SILL - WIN_H, WALL_T, mx, base + WALL_H - (WALL_H - WIN_SILL - WIN_H) / 2, mz, yaw);
      box(buildMatGlass, WIN_W, WIN_H, 0.06, mx, base + WIN_SILL + WIN_H / 2, mz, yaw);
    }
    const det = addBuildDetail(group, mx, base, mz, yaw);
    for (const side of [1, -1]) {
      const z = side * 0.137;
      const panel = (x0, x1, y0, y1) => {
        frame(det, x0, x1, y0, y1, z, buildMatHqL, 0.06);
        bdBox(det, (x1 - x0) - 0.16, (y1 - y0) - 0.16, 0.028, (x0 + x1) / 2, (y0 + y1) / 2, z + side * 0.012, (Math.round(x0 * 10) % 2) ? buildMatHqD : buildMatHq);
        const my = (y0 + y1) / 2, mx0 = (x0 + x1) / 2, w = (x1 - x0) - 0.34, hh = (y1 - y0) - 0.34;
        if (w > 0.2 && hh > 0.2) {
          bdBox(det, w, 0.035, 0.028, mx0, my, z + side * 0.022, buildMatHqGold);
          bdBox(det, Math.min(w, hh) * 0.42, Math.min(w, hh) * 0.42, 0.03, mx0, my, z + side * 0.03, buildMatHqL, 0, 0, Math.PI / 4);
        }
        for (const sx of [-1, 1]) for (const sy of [-1, 1]) bdRivet(det, mx0 + sx * ((x1 - x0) / 2 - 0.055), my + sy * ((y1 - y0) / 2 - 0.055), z + side * 0.02, 0.05, 0.05, 0.03, buildMatHqGold);
      };
      if (t === 'wall') panel(-1.46, 1.46, 0.12, 2.9);
      else if (t === 'half_wall') panel(-1.46, 1.46, 0.12, H - 0.1);
      else if (t === 'wall_window') { panel(-1.46, -0.64, 0.12, 2.9); panel(0.64, 1.46, 0.12, 2.9); panel(-0.6, 0.6, 0.12, 0.98); panel(-0.6, 0.6, 2.24, 2.9); }
      else { panel(-1.46, -0.79, 0.12, 2.9); panel(0.79, 1.46, 0.12, 2.9); panel(-0.75, 0.75, 2.27, 2.9); }
      bdBox(det, 3.02, 0.075, 0.055, 0, 0.085, z, buildMatHqGold); bdBox(det, 3.02, 0.075, 0.055, 0, H - 0.07, z, buildMatHqGold);
      if (t === 'wall_window') frame(det, -0.64, 0.64, 0.96, 2.26, z + side * 0.03, buildMatHqGold, 0.08);
      if (t === 'wall_doorway') {
        bdBox(det, 0.16, 2.12, 0.07, -0.82, 1.06, z, buildMatHqL); bdBox(det, 0.16, 2.12, 0.07, 0.82, 1.06, z, buildMatHqL);
        bdBox(det, 1.82, 0.16, 0.07, 0, 2.2, z, buildMatHqL);
        bdBox(det, 1.55, 0.04, 0.08, 0, 2.2, z + side * 0.02, buildMatHqGold);
      }
    }
    bdBox(det, 3.04, 0.095, WALL_T + 0.07, 0, H - 0.015, 0, buildMatHqL);
    // Slim gold crest rail along the cap; never a plate spanning the room.
    const crest = bdBox(det, 2.4, 0.035, 0.07, 0, t === 'half_wall' ? H - 0.02 : 3.045, 0, buildMatHqGold);
    return;
  }
  if (t === 'floor_sq' || t === 'floor_tri') {
    if (t === 'floor_sq') box(buildMatHqD, BUILD_CELL, FLOOR_T, BUILD_CELL, d.cx, d.top - FLOOR_T / 2, d.cz, d.yaw);
    else tierMesh(group, TRI_GEO, buildMatHqD, 1, FLOOR_T, 1, d.x, d.top - FLOOR_T, d.z, -d.yaw);
    const det = addBuildDetail(group, t === 'floor_sq' ? d.cx : d.x, d.top, t === 'floor_sq' ? d.cz : d.z, t === 'floor_sq' ? d.yaw : -d.yaw);
    if (t === 'floor_sq') {
      bdBox(det, 2.72, 0.035, 2.72, 0, 0.012, 0, buildMatHqL);
      frame(det, -1.43, 1.43, -1.43, 1.43, 0.03, buildMatHqD, 0.14);
      const a = bdBox(det, 1.35, 0.026, 1.35, 0, 0.034, 0, buildMatHq, 0, Math.PI / 4, 0);
      const b2 = bdBox(det, 0.8, 0.026, 0.8, 0, 0.05, 0, buildMatHqGold, 0, Math.PI / 4, 0);
      const c2 = bdBox(det, 0.3, 0.03, 0.3, 0, 0.066, 0, buildMatHqL, 0, Math.PI / 4, 0);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) bdRivet(det, sx * 1.31, 0.04, sz * 1.31, 0.085, 0.032, 0.085, buildMatHqGold);
      for (const s of [-1, 1]) { bdBox(det, 3.06, 0.1, 0.08, 0, -0.055, s * 1.49, buildMatHqGold); bdBox(det, 0.08, 0.1, 3.06, s * 1.49, -0.055, 0, buildMatHqGold); }
      for (const u of [-1.05, 0, 1.05]) bdBox(det, 0.15, 0.1, 2.9, u, -0.245, 0, buildMatHqD);
    } else {
      tierTriTri(det, 0.9, 0.012, 0.03, buildMatHqL);
      tierTriTri(det, 0.74, 0.03, 0.03, buildMatHqD);
      tierTriTri(det, 0.54, 0.048, 0.03, buildMatHq);
      tierTriTri(det, 0.34, 0.064, 0.03, buildMatHqGold);
      tierTriTri(det, 0.16, 0.08, 0.03, buildMatHqL);
      const pts = triLocalPoly(0);
      for (let k = 0; k < 3; k++) {
        const a = pts[k], b = pts[(k + 1) % 3], dx = b[0] - a[0], dz = b[1] - a[1];
        bdBox(det, Math.hypot(dx, dz) * 0.975, 0.075, 0.095, ((a[0] + b[0]) / 2) * 0.982, -0.03, ((a[1] + b[1]) / 2) * 0.982, buildMatHqGold, 0, Math.atan2(-dz, dx), 0);
        bdRivet(det, a[0] * 0.85, 0.05, a[1] * 0.85, 0.07, 0.03, 0.07, buildMatHqGold);
      }
    }
    return;
  }
  if (t === 'stairs') {
    const commonBottom = d.terrainFoot - 0.3;
    for (const tr of d.treads) { const h = tr.top - commonBottom; if (h > 0) box(buildMatHqD, ST_W, h, ST_TREAD, tr.x, (commonBottom + tr.top) / 2, tr.z, tr.yaw); }
    if (d.land) { const padH = d.land.top - commonBottom; if (padH > 0) box(buildMatHqD, ST_W, padH, ST_W, d.land.x, (commonBottom + d.land.top) / 2, d.land.z, d.land.yaw); }
    const det = addBuildDetail(group, 0, 0, 0, 0);
    let ti = 0;
    for (const tr of d.treads) {
      if (tr.top - commonBottom <= 0) continue;
      const cs = Math.cos(tr.yaw), sn = Math.sin(tr.yaw), fx = Math.sin(tr.yaw), fz = Math.cos(tr.yaw);
      bdBox(det, ST_W - 0.08, 0.03, ST_TREAD * 0.86, tr.x, tr.top + 0.012, tr.z, ti % 2 ? buildMatHq : buildMatHqL, 0, tr.yaw, 0);
      bdBox(det, ST_W - 0.16, 0.035, 0.035, tr.x + fx * (ST_TREAD / 2 - 0.02), tr.top - 0.01, tr.z + fz * (ST_TREAD / 2 - 0.02), buildMatHqGold, 0, tr.yaw, 0);
      bdBox(det, ST_W - 0.05, 0.24, 0.03, tr.x + fx * (ST_TREAD / 2 + 0.01), tr.top - 0.152, tr.z + fz * (ST_TREAD / 2 + 0.01), buildMatHq, 0, tr.yaw, 0);
      for (const side of [-1, 1]) {
        const px = tr.x + cs * side * (ST_W / 2 - 0.07), pz = tr.z - sn * side * (ST_W / 2 - 0.07);
        bdRivet(det, px, tr.top + 0.036, pz, 0.052, 0.028, 0.052, buildMatHqGold, tr.yaw);
      }
      ti++;
    }
    if (d.land && d.land.top - commonBottom > 0) {
      const L = d.land;
      bdBox(det, ST_W - 0.14, 0.03, ST_W - 0.14, L.x, L.top + 0.014, L.z, buildMatHqL);
      const dia = bdBox(det, 0.6, 0.028, 0.6, L.x, L.top + 0.032, L.z, buildMatHqGold, 0, Math.PI / 4, 0);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) bdRivet(det, L.x + sx * (ST_W / 2 - 0.12), L.top + 0.036, L.z + sz * (ST_W / 2 - 0.12), 0.065, 0.03, 0.065, buildMatHqGold);
      bdBox(det, ST_W + 0.02, 0.09, 0.08, L.x, L.top - 0.03, L.z + ST_W / 2 - 0.02, buildMatHqGold);
      bdBox(det, ST_W + 0.02, 0.09, 0.08, L.x, L.top - 0.03, L.z - ST_W / 2 + 0.02, buildMatHqGold);
    }
    return;
  }
  if (t === 'l_stairs' || t === 'u_stairs') {
    const RAIL_T = 0.14, RAIL_H = 0.16, TREAD_T = 0.09;
    for (const tr of d.treads) tierMesh(group, unitBox, buildMatHqD, ST_W, TREAD_T, d.tread, tr.x, tr.top - TREAD_T / 2, tr.z, tr.yaw);
    if (d.land) tierMesh(group, unitBox, buildMatHqD, d.land.hx * 2, 0.08, d.land.hz * 2, d.land.x, d.land.top - 0.04, d.land.z, d.land.yaw);
    for (const fl of d.flights) {
      const slope = Math.atan2(fl.y1 - fl.y0, fl.len), cs = Math.cos(fl.yaw), sn = Math.sin(fl.yaw);
      const midx = fl.x + sn * fl.len / 2, midz = fl.z + cs * fl.len / 2, midy = (fl.y0 + fl.y1) / 2 + 0.12 - (RAIL_H / 2) * Math.cos(slope);
      for (const side of [-1, 1]) {
        const off = side * (ST_W / 2 - RAIL_T / 2);
        const m = tierMesh(group, unitBox, buildMatHqD, RAIL_T, RAIL_H, fl.len, midx + cs * off, midy, midz - sn * off, 0);
        m.rotation.order = 'YXZ'; m.rotation.y = fl.yaw; m.rotation.x = -slope;
      }
    }
    const det = addBuildDetail(group, 0, 0, 0, 0);
    let ti = 0;
    for (const tr of d.treads) {
      const cs = Math.cos(tr.yaw), sn = Math.sin(tr.yaw);
      bdBox(det, ST_W - 0.09, 0.03, d.tread * 0.75, tr.x, tr.top + 0.012, tr.z, ti % 2 ? buildMatHq : buildMatHqL, 0, tr.yaw, 0);
      for (const side of [-1, 1]) {
        const ox = cs * side * (ST_W / 2 - 0.075), oz = -sn * side * (ST_W / 2 - 0.075);
        bdBox(det, 0.065, 0.03, d.tread * 0.8, tr.x + ox, tr.top + 0.034, tr.z + oz, buildMatHqGold, 0, tr.yaw, 0);
      }
      ti++;
    }
    if (d.land) {
      const L = d.land, cs = Math.cos(L.yaw), sn = Math.sin(L.yaw), n = 3, gap = 0.032;
      const w = (L.hx * 2 - 0.14 - gap * (n - 1)) / n;
      for (let i = 0; i < n; i++) {
        const lx = -L.hx + 0.07 + w / 2 + i * (w + gap);
        bdBox(det, w, 0.03, L.hz * 2 * 0.82, L.x + lx * cs, L.top + 0.014, L.z - lx * sn, i % 2 ? buildMatHq : buildMatHqL, 0, L.yaw, 0);
      }
      bdBox(det, L.hx * 2 - 0.1, 0.03, 0.06, L.x, L.top + 0.03, L.z + L.hz - 0.1, buildMatHqGold);
      bdBox(det, L.hx * 2 - 0.1, 0.03, 0.06, L.x, L.top + 0.03, L.z - L.hz + 0.1, buildMatHqGold);
      bdBox(det, 0.06, 0.03, L.hz * 2 - 0.14, L.x + L.hx - 0.1, L.top + 0.03, L.z, buildMatHqGold);
    }
    for (const fl of d.flights) {
      const slope = Math.atan2(fl.y1 - fl.y0, fl.len), cs = Math.cos(fl.yaw), sn = Math.sin(fl.yaw);
      const midx = fl.x + sn * fl.len / 2, midz = fl.z + cs * fl.len / 2, midy = (fl.y0 + fl.y1) / 2 + 0.12 - (RAIL_H / 2) * Math.cos(slope);
      for (const side of [-1, 1]) {
        const off = side * (ST_W / 2 - RAIL_T / 2);
        const rg = new THREE.Group(); rg.position.set(midx + cs * off, midy, midz - sn * off); rg.rotation.order = 'YXZ'; rg.rotation.x = -slope; rg.rotation.y = fl.yaw; det.add(rg);
        bdBox(rg, RAIL_T + 0.02, 0.04, fl.len * 0.985, 0, RAIL_H / 2 + 0.006, 0, buildMatHqGold);
        bdBox(rg, RAIL_T * 0.5, 0.03, fl.len * 0.985, 0, RAIL_H / 2 + 0.034, 0, buildMatHqL);
        for (const u of [-0.34, 0, 0.34]) bdRivet(rg, 0, RAIL_H / 2 + 0.021, u * fl.len, 0.05, 0.03, 0.05, buildMatHqD);
      }
    }
    return;
  }
}

function buildTierHighVisual(tier, d, group) {
  if (tier === 'stone') return buildStoneHighVisual(d, group);
  if (tier === 'metal') return buildMetalHighVisual(d, group);
  if (tier === 'high_quality_metal') return buildHqHighVisual(d, group);
  return buildWoodPieceHighFallback(d, group);
}
// Wood normally runs through the original builder; this is only used if a
// caller explicitly asks the tier dispatcher for wood.
function buildWoodPieceHighFallback(d, group) {
  const scratch = new THREE.Group();
  buildPieceInto(Object.assign({}, d, { tier: 'wood' }), scratch, [], [], true);
  const g = scratch.clone();
  g.userData.buildHigh = true; group.add(g);
}

// ---- Far LOD primitives: blocky solid-colour stand-ins, one per piece ------
// Built per piece/tier (tier selects the shared colour material) and attached
// as group.userData.buildLod. They are NEVER physics colliders or nav input.
function buildLodPrimitive(tier, d) {
  const g = new THREE.Group();
  g.name = 'build-lod';
  g.userData.buildLod = true;
  // LOD meshes live on render layer 1 (the main camera enables it). Every
  // default Raycaster only tests layer 0, so the far stand-in primitive can
  // never steal crosshair/furniture/placement raycasts even while hidden.
  g.layers.set(1);
  g.visible = false;
  const mat = buildLodMats[normalizeTier(tier)] || buildLodMats.wood;
  const add = (sx, sy, sz, x, y, z, ry) => { const m = new THREE.Mesh(unitBox, mat); m.scale.set(sx, sy, sz); m.position.set(x, y, z); if (ry) m.rotation.y = ry; m.userData.buildLod = true; m.layers.set(1); g.add(m); return m; };
  const t = d.type;
  if (t === 'foundation_sq') add(BUILD_CELL, d.top - d.bottom, BUILD_CELL, d.cx, (d.top + d.bottom) / 2, d.cz, d.yaw);
  else if (t === 'foundation_tri') { const m = new THREE.Mesh(TRI_GEO, mat); m.scale.set(1, d.top - d.bottom, 1); m.position.set(d.x, d.bottom, d.z); m.rotation.y = -d.yaw; m.userData.buildLod = true; m.layers.set(1); g.add(m); }
  else if (t === 'wall') add(BUILD_CELL, WALL_H, WALL_T, d.mid[0], d.base + WALL_H / 2, d.mid[1], d.yaw);
  else if (t === 'half_wall') add(BUILD_CELL, HALF_WALL_HEIGHT, WALL_T, d.mid[0], d.base + HALF_WALL_HEIGHT / 2, d.mid[1], d.yaw);
  else if (t === 'wall_window' || t === 'wall_doorway') {
    // Far wall stand-in: one flat body plus a darker opening notch is not worth
    // a mesh — a single full-cell thin slab reads as the wall from 40+ m.
    add(BUILD_CELL, WALL_H, WALL_T, d.mid[0], d.base + WALL_H / 2, d.mid[1], d.yaw);
  } else if (t === 'floor_sq') add(BUILD_CELL, FLOOR_T, BUILD_CELL, d.cx, d.top - FLOOR_T / 2, d.cz, d.yaw);
  else if (t === 'floor_tri') { const m = new THREE.Mesh(TRI_GEO, mat); m.scale.set(1, FLOOR_T, 1); m.position.set(d.x, d.top - FLOOR_T, d.z); m.rotation.y = -d.yaw; m.userData.buildLod = true; m.layers.set(1); g.add(m); }
  else if (t === 'stairs') {
    const commonBottom = d.terrainFoot - 0.3;
    const n = d.treads.length || 1;
    for (const tr of d.treads) { const h = Math.max(0.05, tr.top - commonBottom); add(ST_W, h, ST_TREAD, tr.x, (commonBottom + tr.top) / 2, tr.z, tr.yaw); }
    if (d.land) { const ph = Math.max(0.05, d.land.top - commonBottom); add(ST_W, ph, ST_W, d.land.x, (commonBottom + d.land.top) / 2, d.land.z, d.land.yaw); }
  } else if (t === 'l_stairs' || t === 'u_stairs') {
    for (const tr of d.treads) add(ST_W, 0.09, d.tread, tr.x, tr.top - 0.045, tr.z, tr.yaw);
    if (d.land) add(d.land.hx * 2, 0.08, d.land.hz * 2, d.land.x, d.land.top - 0.04, d.land.z, d.land.yaw);
    for (const fl of d.flights) {
      const slope = Math.atan2(fl.y1 - fl.y0, fl.len), cs = Math.cos(fl.yaw), sn = Math.sin(fl.yaw);
      const midx = fl.x + sn * fl.len / 2, midz = fl.z + cs * fl.len / 2, midy = (fl.y0 + fl.y1) / 2 + 0.06;
      const m = add(0.16, 0.16, fl.len, midx, midy, midz, 0); m.rotation.order = 'YXZ'; m.rotation.y = fl.yaw; m.rotation.x = -slope;
    }
  }
  return g;
}
// Let the main camera see the far-LOD render layer (raycasters stay on 0).
camera.layers.enable(1);

function pieceVisualCenter(d) {
  const x = Number(d.cx != null ? d.cx : (Array.isArray(d.mid) ? d.mid[0] : d.x)) || 0;
  const z = Number(d.cz != null ? d.cz : (Array.isArray(d.mid) ? d.mid[1] : d.z)) || 0;
  let y0 = Number.isFinite(Number(d.minY)) ? Number(d.minY) : (Number.isFinite(Number(d.bottom)) ? Number(d.bottom) : Number(d.base) || 0);
  let y1 = Number.isFinite(Number(d.maxY)) ? Number(d.maxY) : (Number.isFinite(Number(d.top)) ? Number(d.top) : ((Number(d.base) || 0) + WALL_H));
  if (!(y1 > y0)) y1 = y0 + WALL_H;
  return new THREE.Vector3(x, (y0 + y1) / 2, z);
}
// Attach (or refresh) the tier high/LOD pair on a piece group after visuals
// were built. Purely visual bookkeeping: no collider/floor/nav work.
function attachBuildVisualMeta(piece) {
  const group = piece.group, d = piece.d || {};
  const old = group.userData.buildLod;
  if (old && old.parent === group) group.remove(old);
  const lod = buildLodPrimitive(piece.tier || 'wood', d);
  group.add(lod);
  group.userData.buildLod = lod;
  piece.lodGroup = lod;
  piece.lodActive = false;
  piece.center = pieceVisualCenter(d);
  piece.visualKey = detailBuilderKey(d.type, piece.tier || 'wood');
  piece.lodKey = lodBuilderKey(d.type);
  setPieceLod(piece, false);
}
function setPieceLod(piece, far) {
  if (!piece || !piece.group) return;
  const lod = piece.group.userData.buildLod || piece.lodGroup;
  if (!lod) return;
  piece.lodActive = !!far;
  lod.visible = !!far;
  for (const child of piece.group.children) {
    if (child === lod) continue;
    // Ghosts/debug helpers have no buildHigh flag; leave their visibility.
    if (child.userData.buildLod) { child.visible = !!far; continue; }
    if (child.userData.buildHigh || child.isMesh) child.visible = !far;
  }
}
function updateBuildingLOD() {
  for (const piece of BUILD.pieces) {
    if (!piece.group || !piece.group.userData.buildLod) continue;
    const c = piece.center || (piece.center = pieceVisualCenter(piece.d || {}));
    const far = camera.position.distanceToSquared(c) > BUILD_LOD_DISTANCE * BUILD_LOD_DISTANCE;
    if (!!piece.lodActive !== far) setPieceLod(piece, far);
  }
}
// In-place tier visual swap for build:tier. Only the rendered children of the
// SAME group are rebuilt; colliders, floors, uid/links and physics are untouched
// and no shard/gib path is entered.
function rebuildPieceTierVisual(piece, tier) {
  if (!piece || !piece.group) return false;
  const next = normalizeTier(tier), d = piece.d || {};
  piece.group.clear();
  delete piece.group.userData.buildDetail;
  delete piece.group.userData.buildLod;
  piece.tier = next;
  piece.d.tier = next;
  buildTierVisualForPiece(piece);
  attachBuildVisualMeta(piece);
  return true;
}
function buildTierVisualForPiece(piece) {
  const d = Object.assign({}, piece.d, { tier: piece.tier || 'wood' });
  // Physics already exists: only run the visual builder (canonical physics is
  // never regenerated for an upgrade).
  buildPieceVisualOnly(d, piece.group);
}
function buildPieceVisualOnly(d, group) {
  const tier = normalizeTier(d.tier);
  if (tier === 'wood') {
    mutePhysicsRegistration++;
    try {
      const scratchColliders = [], scratchFloors = [];
      buildPieceInto(Object.assign({}, d, { tier: 'wood' }), group, scratchColliders, scratchFloors, false);
    } finally { mutePhysicsRegistration--; }
  } else buildTierHighVisual(tier, d, group);
}

// Read-only summary of the detailed building-piece models for browser probes.
function describeBuildPiece(piece) {
  const g = piece.group, det = g.userData.buildDetail;
  const lod = g.userData.buildLod || null;
  const direct = g.children.filter((c) => c.isMesh && !c.userData.buildLod);
  const detail = [];
  if (det) det.traverse((o) => { if (o.isMesh) detail.push(o); });
  const lodMeshes = lod ? lod.children.filter((c) => c.isMesh) : [];
  return {
    type: piece.type, id: piece.id, tier: normalizeTier(piece.tier),
    highBuilderKey: detailBuilderKey(piece.type, normalizeTier(piece.tier)),
    lodBuilderKey: lodBuilderKey(piece.type),
    lodKey: piece.lodKey || lodBuilderKey(piece.type),
    visualKey: piece.visualKey || detailBuilderKey(piece.type, normalizeTier(piece.tier)),
    hasLod: !!lod, lodMeshes: lodMeshes.length, lodColors: [...new Set(lodMeshes.map((m) => '#' + m.material.color.getHexString()))],
    lodVisible: !!(lod && lod.visible), lodActive: !!piece.lodActive,
    highVisible: direct.length > 0 && direct.every((m) => m.visible !== false) && detail.every((m) => m.visible !== false),
    directMeshes: direct.length, detailMeshes: detail.length, totalVisibleMeshes: direct.length + detail.length,
    hasDetailGroup: !!det, detailGroupName: det ? det.name : null,
    detailColors: [...new Set(detail.map((m) => '#' + m.material.color.getHexString()))],
    detailMaterials: [...new Set(detail.map((m) => m.material.type))],
    detailVertices: detail.reduce((a, m) => a + m.geometry.attributes.position.count, 0),
    detailAllFlagged: detail.every((m) => m.userData.buildDetail === true),
    detailRoughness: [...new Set(detail.map((m) => m.material.roughness))],
    detailMetalness: [...new Set(detail.map((m) => m.material.metalness))],
  };
}
const buildModelsAPI = {
  detailMaterialPalette: ['plankL', 'plankR', 'timber', 'timberL', 'stoneL', 'stoneD', 'mortar', 'iron', 'brass'],
  get pieces() { return BUILD.pieces.map(describeBuildPiece); },
  get totalsByType() {
    const out = {};
    for (const p of BUILD.pieces) {
      const s = describeBuildPiece(p);
      if (!out[p.type]) out[p.type] = { count: 0, direct: s.directMeshes, details: s.detailMeshes, total: s.totalVisibleMeshes, colors: s.detailColors };
      out[p.type].count++;
    }
    return out;
  },
  describe: describeBuildPiece,
};

function pieceName(type) {
  const p = BUILD_BY_ID[type];
  return p ? p.name : type;
}

// ---- Structural stability: foundation-rooted support potential ------------
// A building is an electrical-like resistor network. Each foundation is fed
// from an ideal 100% source through a finite source conductance; every piece
// is a structural conductor with a type-specific dead-load leak to ground.
// Gauss-Seidel relaxation solves the resulting node potentials. Wider/more
// numerous foundation bases feed the network in parallel (raising potentials
// and allowing more height), while every extra storey or horizontal tile
// consumes support and decays the potential. Disconnected floating pieces
// solve to 0 and collapse immediately. Foundations always report 100%.
const STABILITY_SOURCE_VOLTAGE = 100;
const STABILITY_MIN_VOLTAGE = 25;
const STABILITY_SOURCE_CONDUCTANCE = 20.0;
// Half Wall uses the same link/load as a full wall (shared contract with
// server/base-blueprints.js stabilityReport so blueprint validation and
// in-game stability agree).
const STABILITY_LINK = { wall: 0.95, wall_window: 0.90, wall_doorway: 0.88, half_wall: 0.95, floor_sq: 0.90, floor_tri: 0.80, stairs: 0.85, l_stairs: 0.82, u_stairs: 0.80 };
const STABILITY_LOAD = { wall: 0.050, wall_window: 0.055, wall_doorway: 0.060, half_wall: 0.050, floor_sq: 0.024, floor_tri: 0.012, stairs: 0.055, l_stairs: 0.065, u_stairs: 0.075 };
let stabilitySolving = false;

function stabilityLink(type) { return STABILITY_LINK[type] || 1; }
function stabilityLoad(type) { return STABILITY_LOAD[type] || 0.055; }

// Two floor-family slabs tie together structurally only when their footprints
// share a real boundary edge (not just a single diagonal corner).
function stabilityPolysShareEdge(a, b) {
  if (!a || !b || a.length < 3 || b.length < 3) return false;
  for (let k = 0; k < a.length; k++) {
    const va = a[k], vb = a[(k + 1) % a.length];
    const samples = [[(va[0] + vb[0]) / 2, (va[1] + vb[1]) / 2], va, vb];
    let hits = 0;
    for (const q of samples) {
      const [qx, qz] = closestOnPoly(b, q[0], q[1]);
      if (Math.hypot(q[0] - qx, q[1] - qz) <= 0.07) hits++;
    }
    if (hits >= 2) return true;
  }
  return false;
}

function computeBuildingStabilityReport() {
  const pieces = BUILD.pieces, n = pieces.length;
  const index = new Map(pieces.map((p, i) => [p.id, i]));
  const adj = Array.from({ length: n }, () => new Map());
  const addEdge = (i, j, g) => {
    if (i === j || i < 0 || j < 0 || i >= n || j >= n) return;
    if (!(g > 0)) return;
    const old = adj[i].get(j) || 0;
    if (g > old) { adj[i].set(j, g); adj[j].set(i, g); }
  };
  // Explicit placement relations are structural ties. Snapshot/serialized
  // descriptors carry all three fields; any existing target is a support.
  for (let i = 0; i < n; i++) {
    const p = pieces[i], d = p.d || {};
    const refs = [d.sup, d.fid, d.snapFloor];
    for (const ref of refs) {
      if (ref == null) continue;
      const j = index.get(ref);
      if (j == null) continue;
      addEdge(i, j, Math.min(stabilityLink(p.type), stabilityLink(pieces[j].type)));
    }
  }
  // A new floor tile may land flush against several existing neighbours while
  // snapFloor records only one anchor. Every shared-edge slab contact shares
  // load, which is what lets a broad foundation platform support a taller
  // central span than a single narrow column.
  for (let i = 0; i < n; i++) {
    const a = pieces[i];
    if (!IS_FLOOR(a.type) || !a.d || !a.d.poly) continue;
    for (let j = i + 1; j < n; j++) {
      const b = pieces[j];
      if (!IS_FLOOR(b.type) || !b.d || !b.d.poly) continue;
      if (Math.abs((a.maxY || 0) - (b.maxY || 0)) > 0.06) continue;
      if (!stabilityPolysShareEdge(a.d.poly, b.d.poly)) continue;
      addEdge(i, j, Math.min(stabilityLink(a.type), stabilityLink(b.type)) * 0.96);
    }
  }
  const V = new Float64Array(n);
  for (let i = 0; i < n; i++) V[i] = IS_FOUND(pieces[i].type) ? 100 : 45;
  const maxIter = Math.max(800, Math.min(6000, n * 60));
  for (let iter = 0; iter < maxIter; iter++) {
    let biggest = 0;
    for (let i = 0; i < n; i++) {
      const p = pieces[i], src = IS_FOUND(p.type);
      let sum = src ? STABILITY_SOURCE_CONDUCTANCE * STABILITY_SOURCE_VOLTAGE : 0;
      let den = src ? STABILITY_SOURCE_CONDUCTANCE : stabilityLoad(p.type);
      for (const [j, g] of adj[i]) { sum += g * V[j]; den += g; }
      const nv = den > 0 ? sum / den : 0;
      const delta = Math.abs(nv - V[i]);
      if (delta > biggest) biggest = delta;
      V[i] = nv;
    }
    if (biggest < 1e-6) break;
  }
  return pieces.map((p, i) => {
    const foundation = IS_FOUND(p.type);
    const raw = foundation ? 100 : ((V[i] - STABILITY_MIN_VOLTAGE) / (100 - STABILITY_MIN_VOLTAGE)) * 100;
    return { piece: p, voltage: foundation ? 100 : V[i], stability: Math.round(Math.max(-9999, raw) * 10) / 10, connected: foundation || adj[i].size > 0 };
  });
}

function writeBuildingStability(report) {
  for (const row of report) {
    row.piece.stability = row.stability;
    row.piece.stabilityPercent = row.stability;
    row.piece.supportVoltage = Math.round(Math.max(0, row.voltage) * 10) / 10;
  }
}

// Recalculate every piece after a placement/removal. Any non-foundation at
// zero or below breaks immediately with the same physical shard animation as
// any other break; removed supports can therefore cascade through a whole
// structure until only a stable, foundation-connected remainder survives.
function recalculateBuildingStability(options = {}) {
  if (stabilitySolving) return [];
  const breakUnstable = options.breakUnstable !== false;
  const removed = [];
  stabilitySolving = true;
  try {
    for (let pass = 0; pass < 40; pass++) {
      const report = computeBuildingStabilityReport();
      writeBuildingStability(report);
      if (!breakUnstable) return removed;
      const unstable = report.filter((r) => !IS_FOUND(r.piece.type) && r.stability <= 0);
      if (!unstable.length) break;
      unstable.sort((a, b) => a.stability - b.stability || a.piece.id - b.piece.id);
      for (const row of unstable) {
        const p = row.piece;
        if (!BUILD.pieces.includes(p)) continue;
        removed.push({ id: p.id, type: p.type, stability: row.stability, supportVoltage: row.voltage });
        removePiece(p, { debris: true, stability: false });
      }
    }
  } finally { stabilitySolving = false; }
  return removed;
}

// ---- commit / remove ------------------------------------------------
function commitSlot(slot) {
  if (BUILD.pieces.length >= MAX_PIECES) {
    return { ok: false, reason: 'limit' };
  }
  const v = validateSlot(slot);
  if (!v.ok) {
    return { ok: false, reason: v.reason };
  }
  const d = v.d;
  const piece = {
    type: d.type, id: BUILD.nextId++, tier: normalizeTier(d.tier), fid: d.fid, yaw: d.yaw, e: d.e,
    poly: d.poly, minY: d.minY, maxY: d.maxY, d,
    group: new THREE.Group(), meshes: [], colliders: [], floors: [],
  };
  if (d.x != null) { piece.x = d.x; piece.z = d.z; }
  buildPieceInto(d, piece.group, piece.colliders, piece.floors, false);
  attachBuildVisualMeta(piece);
  // C4 contact needs to know which structural piece a solid collider belongs
  // to; the geometry and collision rules themselves are unchanged.
  for (const c of piece.colliders) c.buildPieceRef = piece;
  buildGroup.add(piece.group);
  BUILD.pieces.push(piece);
  if ((d.type === 'foundation_sq' || d.type === 'foundation_tri') && BUILD.level === null) {
    BUILD.level = d.top;
  }
  if (MP && !applyingRemote) MP.publishBuildAdd(piece);
  // Stability is checked AFTER the piece exists as a real building member:
  // an unsupported/overloaded placement briefly stands then immediately
  // breaks into shards (and is reported false to the placer). If the NEW
  // piece itself cannot carry its load, collapse only that new piece first;
  // its transient weight must not knock down an already-stable top course.
  const tentative = computeBuildingStabilityReport();
  writeBuildingStability(tentative);
  const own = tentative.find((row) => row.piece === piece);
  if (own && !IS_FOUND(piece.type) && own.stability <= 0) {
    removePiece(piece, { debris: true, stability: false });
    recalculateBuildingStability(); // refresh existing structure; new piece is already gone
    return { ok: false, reason: 'unstable', piece };
  }
  // Stable new piece: normal full-building check can still cascade-break any
  // existing member pushed to zero by the added load/support redistribution.
  recalculateBuildingStability();
  if (!BUILD.pieces.includes(piece)) return { ok: false, reason: 'unstable', piece };
  return { ok: true, piece };
}

// ---- Physical building shards ------------------------------------------------
// Every removed/breaking piece is tessellated into five rigid shard meshes.
// The union of the shards is the ORIGINAL rendered geometry: each shard owns
// an exact subset of the source triangles (position/normal/uv/material
// preserved), so conceptually the pieces can be rearranged to rebuild the
// wall/floor/stair/etc. They are purely aesthetic: no colliders or gameplay.
const BUILD_SHARD_COUNT = 5;
const BUILD_SHARD_DURATION = 10;
const BUILD_SHARD_GRAVITY = 25;
const BUILD_SHARD_BOUNCE = 0.32;
// A break is a burst, not a wobble. Every shard gets its own outward radial
// launch, strong lift off the surface and a fast tumble so even the bottom
// strip visibly flies clear instead of dropping straight back onto its origin.
const BUILD_SHARD_BURST = {
  outwardSpeedMin: 4.4, outwardSpeedRange: 2.4,
  liftSpeedMin: 6.0, liftSpeedRange: 2.5,
  spinSpeedMin: 7.0, spinSpeedRange: 4.5,
  fanHalfAngle: 0.34, sideJitter: 0.45,
};
const BUILD_SHARD_GROUND_FRICTION = 0.76;
const BUILD_SHARD_GROUND_SPIN_DAMPING = 0.82;
// Once a shard has lost its launch energy, let it topple onto its broad flat
// face instead of freezing on whatever corner happened to touch the terrain.
// The orientation eases over this time constant while the *real* mesh vertices
// (not a rotated bounding box) are kept on the ground.
const BUILD_SHARD_SETTLE_TAU = 0.11;
const BUILD_SHARD_BOUNCE_MIN_IMPACT = 1.35;
const buildingShards = [];
const BUILD_SHARD_STATS = { events: 0, spawned: 0, settled: 0, removed: 0, lastType: null, lastPieceId: null, lastCount: 0, lastTriangles: 0 };
const _bsMatrix = new THREE.Matrix4();
const _bsNormal = new THREE.Matrix3();
const _bsVec = new THREE.Vector3();
const _bsAxis = new THREE.Vector3();
const _bsSpin = new THREE.Quaternion();
const _bsP = new THREE.Vector3();
const _bsThin = new THREE.Vector3();
const _bsUp = new THREE.Vector3();
const _bsTarget = new THREE.Quaternion();

// Lowest real rendered point relative to the local terrain. Using every local
// vertex (rather than the enclosing oriented box) means a wedge's empty box
// corner can never hold the visible piece in mid-air.
function buildingShardGroundGap(r) {
  const p = r.holder.position, pts = r.support, q = r.holder.quaternion;
  let gap = Infinity;
  for (let i = 0; i < pts.length; i += 3) {
    _bsP.set(pts[i], pts[i + 1], pts[i + 2]).applyQuaternion(q);
    const d = p.y + _bsP.y - groundAt(p.x + _bsP.x, p.z + _bsP.z);
    if (d < gap) gap = d;
  }
  return gap;
}

// Pick the nearest stable flat pose: the thinnest local axis becomes the
// terrain normal (keeping its current hemisphere). A wall strip's thin axis
// is Z so it falls onto its broad face; flat floor bands already point Y up.
function buildingShardFlatTarget(r) {
  const p = r.holder.position, e = 0.14;
  _bsUp.set(groundAt(p.x - e, p.z) - groundAt(p.x + e, p.z), 2 * e,
    groundAt(p.x, p.z - e) - groundAt(p.x, p.z + e)).normalize();
  _bsThin.copy(r.thinAxis).applyQuaternion(r.holder.quaternion);
  if (_bsThin.dot(_bsUp) < 0) _bsUp.negate();
  const dot = THREE.MathUtils.clamp(_bsThin.dot(_bsUp), -1, 1);
  _bsAxis.crossVectors(_bsThin, _bsUp);
  if (_bsAxis.lengthSq() < 1e-12) return r.holder.quaternion.clone();
  _bsAxis.normalize();
  _bsTarget.setFromAxisAngle(_bsAxis, Math.acos(dot));
  return _bsTarget.clone().multiply(r.holder.quaternion).normalize();
}

function beginShardSettle(r) {
  if (r.settling) return;
  r.settling = true;
  r.settleTarget = buildingShardFlatTarget(r);
  r.vel.set(0, 0, 0);
  r.angVel.set(0, 0, 0);
}

function spawnBuildingShards(piece) {
  if (!piece || !piece.group) return [];
  // Shards are tessellated from the HIGH-detail level even when the far LOD is
  // currently displayed: show high children and skip the LOD primitives.
  const lodRoot = piece.group.userData.buildLod || null;
  if (lodRoot) lodRoot.visible = false;
  for (const child of piece.group.children) if (child !== lodRoot) child.visible = true;
  piece.lodActive = false;
  piece.group.updateMatrixWorld(true);
  // Gather triangles (world-space) with their original material.
  const sources = [];
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  piece.group.traverse((mesh) => {
    if (!mesh.isMesh || !mesh.geometry || !mesh.geometry.attributes || !mesh.geometry.attributes.position) return;
    if (mesh.visible === false) return;
    for (let up = mesh; up && up !== piece.group; up = up.parent) {
      if (up.userData && (up.userData.buildLod || up.name === 'build-lod')) return;
    }
    const geo = mesh.geometry, pos = geo.attributes.position, norm = geo.attributes.normal, uv = geo.attributes.uv;
    const index = geo.index ? geo.index.array : null;
    const triCount = Math.floor((index ? index.length : pos.count) / 3);
    if (!triCount) return;
    const world = mesh.matrixWorld;
    _bsNormal.getNormalMatrix(world);
    const wtri = [];
    for (let t = 0; t < triCount; t++) {
      const tri = { p: [], n: [], u: [], cx: 0, cy: 0, cz: 0 };
      for (let k = 0; k < 3; k++) {
        const vi = index ? index[t * 3 + k] : t * 3 + k;
        _bsVec.fromBufferAttribute(pos, vi).applyMatrix4(world);
        tri.p.push(_bsVec.x, _bsVec.y, _bsVec.z);
        tri.cx += _bsVec.x / 3; tri.cy += _bsVec.y / 3; tri.cz += _bsVec.z / 3;
        if (norm) { _bsVec.fromBufferAttribute(norm, vi).applyMatrix3(_bsNormal).normalize(); tri.n.push(_bsVec.x, _bsVec.y, _bsVec.z); }
        if (uv) tri.u.push(uv.getX(vi), uv.getY(vi));
      }
      if (tri.cx < minX) minX = tri.cx; if (tri.cx > maxX) maxX = tri.cx;
      if (tri.cy < minY) minY = tri.cy; if (tri.cy > maxY) maxY = tri.cy;
      if (tri.cz < minZ) minZ = tri.cz; if (tri.cz > maxZ) maxZ = tri.cz;
      wtri.push(tri);
    }
    sources.push({ mesh, geo, material: mesh.material, wtri, hasNormals: !!norm, hasUV: !!uv });
  });
  if (!sources.length || !Number.isFinite(minX)) return [];
  const ext = { x: maxX - minX, y: maxY - minY, z: maxZ - minZ };
  // Slice along the longest world axis: walls become horizontal bands,
  // floors/foundations become broad strips, mixed stairs become slabs.
  const axis = ext.x >= ext.y && ext.x >= ext.z ? 'x' : (ext.y >= ext.z ? 'y' : 'z');
  const lo = axis === 'x' ? minX : axis === 'y' ? minY : minZ;
  const span = Math.max(1e-5, ext[axis]);
  // Per-shard, per-source-mesh vertex buffers. Materials stay the original ones.
  const buckets = Array.from({ length: BUILD_SHARD_COUNT }, () => new Map());
  let keptTriangles = 0;
  for (const src of sources) {
    for (const tri of src.wtri) {
      const coord = axis === 'x' ? tri.cx : axis === 'y' ? tri.cy : tri.cz;
      let bin = Math.max(0, Math.min(BUILD_SHARD_COUNT - 1, Math.floor((coord - lo) / span * BUILD_SHARD_COUNT)));
      // Mostly straight structural cuts with a tiny deterministic stagger so
      // the result reads as broken material rather than a perfect grid.
      if (bin < BUILD_SHARD_COUNT - 1) {
        const wobble = (Math.sin(tri.cy * 12.9898 + tri.cx * 4.1414 + tri.cz * 7.233) * 0.5) * (span / BUILD_SHARD_COUNT) * 0.16;
        bin = Math.max(0, Math.min(BUILD_SHARD_COUNT - 1, Math.floor((coord + wobble - lo) / span * BUILD_SHARD_COUNT)));
      }
      const key = src.mesh.uuid;
      let b = buckets[bin].get(key);
      if (!b) { b = { material: src.material, p: [], n: [], u: [], hasNormals: src.hasNormals, hasUV: src.hasUV }; buckets[bin].set(key, b); }
      for (const v of tri.p) b.p.push(v);
      if (src.hasNormals) for (const v of tri.n) b.n.push(v);
      if (src.hasUV) for (const v of tri.u) b.u.push(v);
      keptTriangles++;
    }
  }
  const made = [];
  const pieceCenter = new THREE.Vector3((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
  for (let s = 0; s < BUILD_SHARD_COUNT; s++) {
    const entries = [...buckets[s].values()];
    if (!entries.length) continue;
    let bx0 = Infinity, by0 = Infinity, bz0 = Infinity, bx1 = -Infinity, by1 = -Infinity, bz1 = -Infinity;
    for (const b of entries) for (let i = 0; i < b.p.length; i += 3) {
      if (b.p[i] < bx0) bx0 = b.p[i]; if (b.p[i] > bx1) bx1 = b.p[i];
      if (b.p[i + 1] < by0) by0 = b.p[i + 1]; if (b.p[i + 1] > by1) by1 = b.p[i + 1];
      if (b.p[i + 2] < bz0) bz0 = b.p[i + 2]; if (b.p[i + 2] > bz1) bz1 = b.p[i + 2];
    }
    const cx = (bx0 + bx1) / 2, cy = (by0 + by1) / 2, cz = (bz0 + bz1) / 2;
    const holder = new THREE.Group();
    holder.name = 'building-shard-' + piece.type + '-' + piece.id + '-' + s;
    holder.position.set(cx, cy, cz);
    holder.userData.buildingShard = { pieceId: piece.id, type: piece.type, index: s };
    for (const b of entries) {
      const g = new THREE.BufferGeometry();
      const lp = new Float32Array(b.p.length);
      for (let i = 0; i < b.p.length; i += 3) { lp[i] = b.p[i] - cx; lp[i + 1] = b.p[i + 1] - cy; lp[i + 2] = b.p[i + 2] - cz; }
      g.setAttribute('position', new THREE.BufferAttribute(lp, 3));
      if (b.hasNormals && b.n.length === b.p.length) g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(b.n), 3));
      else g.computeVertexNormals();
      if (b.hasUV && b.u.length) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(b.u), 2));
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, b.material);
      holder.add(mesh);
    }
    const half = [Math.max(0.03, (bx1 - bx0) / 2), Math.max(0.03, (by1 - by0) / 2), Math.max(0.03, (bz1 - bz0) / 2)];
    // Outward is measured from the shard's real offset from the broken piece's
    // centre. A centre strip has no useful radial vector, so it gets a
    // deterministic diagonal direction. Fanning the order with s gives each
    // strip a distinct direction while keeping its horizontal velocity
    // outward (positive dot with its own radial) rather than parallel copies.
    const radial = new THREE.Vector3(cx - pieceCenter.x, 0, cz - pieceCenter.z);
    const angle = radial.lengthSq() > 1e-4 ? Math.atan2(radial.z, radial.x) : (s * 2.399963229728653);
    const fan = (s - (BUILD_SHARD_COUNT - 1) / 2) * BUILD_SHARD_BURST.fanHalfAngle;
    const burstAngle = angle + fan;
    const sideJitter = (Math.random() - 0.5) * 2 * BUILD_SHARD_BURST.sideJitter;
    const burstDirX = Math.cos(burstAngle), burstDirZ = Math.sin(burstAngle);
    const outwardSpeed = BUILD_SHARD_BURST.outwardSpeedMin + Math.random() * BUILD_SHARD_BURST.outwardSpeedRange;
    const liftSpeed = BUILD_SHARD_BURST.liftSpeedMin + Math.random() * BUILD_SHARD_BURST.liftSpeedRange;
    const vel = new THREE.Vector3(
      burstDirX * outwardSpeed - burstDirZ * sideJitter,
      liftSpeed,
      burstDirZ * outwardSpeed + burstDirX * sideJitter);
    // Random-axis tumble with a guaranteed speed floor: no shard can merely
    // translate or freeze in its old pose.
    const angVel = new THREE.Vector3(
      (Math.random() - 0.5) * 2 + ((s % 2) ? 0.6 : -0.6),
      (Math.random() - 0.5) * 2 + ((s % 3) - 1) * 0.45,
      (Math.random() - 0.5) * 2 + ((s % 2) ? -0.5 : 0.5));
    angVel.normalize().multiplyScalar(BUILD_SHARD_BURST.spinSpeedMin + Math.random() * BUILD_SHARD_BURST.spinSpeedRange);
    // Thin axis = smallest local bounding extent. Prefer Y on a cube, otherwise
    // the shortest direction (wall thickness Z for these x-sliced wall bands).
    const thinIndex = half[1] <= half[0] && half[1] <= half[2] ? 1 : (half[0] <= half[2] ? 0 : 2);
    const thinAxis = new THREE.Vector3(thinIndex === 0 ? 1 : 0, thinIndex === 1 ? 1 : 0, thinIndex === 2 ? 1 : 0);
    const supportPts = [];
    for (const b of entries) for (let i = 0; i < b.p.length; i += 3) supportPts.push(b.p[i] - cx, b.p[i + 1] - cy, b.p[i + 2] - cz);
    scene.add(holder);
    const rec = { pieceId: piece.id, type: piece.type, index: s, holder, meshes: holder.children.slice(), half, support: new Float32Array(supportPts), thinAxis, vel, angVel, age: 0, ttl: BUILD_SHARD_DURATION, sleeping: false, rest: false, settling: false, settleTarget: null, restGap: null, restNormalDot: null, settledAge: null, triangleCount: entries.reduce((n, b) => n + b.p.length / 9, 0) };
    buildingShards.push(rec); made.push(rec);
    BUILD_SHARD_STATS.spawned++;
  }
  BUILD_SHARD_STATS.events++;
  BUILD_SHARD_STATS.lastType = piece.type; BUILD_SHARD_STATS.lastPieceId = piece.id;
  BUILD_SHARD_STATS.lastCount = made.length;
  BUILD_SHARD_STATS.lastTriangles = keptTriangles;
  return made;
}

function clearBuildingShards() {
  for (const r of buildingShards.slice()) {
    if (r.holder.parent) r.holder.parent.remove(r.holder);
    for (const m of r.meshes) m.geometry.dispose();
    r.disposed = true; r.removed = true;
  }
  buildingShards.length = 0;
}

function updateBuildingShards(dt) {
  for (let i = buildingShards.length - 1; i >= 0; i--) {
    const r = buildingShards[i];
    r.age += dt;
    if (r.age >= r.ttl) {
      if (r.holder.parent) r.holder.parent.remove(r.holder);
      for (const m of r.meshes) m.geometry.dispose();
      r.removed = true; r.inScene = false; r.sleeping = true; r.disposed = true;
      buildingShards.splice(i, 1); BUILD_SHARD_STATS.removed++;
      continue;
    }
    if (r.sleeping) continue;
    if (r.settling) {
      // Second half of the settle: rotation eases onto the broad face while
      // the actual lowest vertex is re-sampled and re-seated on the terrain.
      const k = 1 - Math.exp(-dt / BUILD_SHARD_SETTLE_TAU);
      r.holder.quaternion.slerp(r.settleTarget, k).normalize();
      r.holder.position.x += r.vel.x * dt; r.holder.position.z += r.vel.z * dt;
      r.vel.x *= Math.exp(-dt * 9); r.vel.z *= Math.exp(-dt * 9);
      r.holder.position.y -= buildingShardGroundGap(r);
      // Use the exact flat target quaternion for the final snap: the loop
      // above converges asymptotically, and a visible residual tilt is what
      // previously got frozen into the resting rigid body.
      const targetDot = Math.min(1, Math.abs(r.holder.quaternion.dot(r.settleTarget)));
      const nearlyFlat = targetDot > 0.99995;
      if (nearlyFlat || r.age > 3.0) {
        r.holder.quaternion.copy(r.settleTarget).normalize();
        r.holder.position.y -= buildingShardGroundGap(r);
        r.vel.set(0, 0, 0); r.angVel.set(0, 0, 0);
        r.sleeping = true; r.rest = true; r.settling = false; r.settledAge = r.age;
        r.restGap = buildingShardGroundGap(r);
        // Terrain normal at the final resting spot; flat shards should have
        // their thin axis aligned with it.
        const fp = r.holder.position, fe = 0.14;
        _bsUp.set(groundAt(fp.x - fe, fp.z) - groundAt(fp.x + fe, fp.z), 2 * fe, groundAt(fp.x, fp.z - fe) - groundAt(fp.x, fp.z + fe)).normalize();
        r.restNormalDot = Math.abs(r.thinAxis.clone().applyQuaternion(r.holder.quaternion).dot(_bsUp));
        BUILD_SHARD_STATS.settled++;
      }
      continue;
    }
    r.vel.y -= BUILD_SHARD_GRAVITY * dt;
    r.holder.position.addScaledVector(r.vel, dt);
    const spin = r.angVel.length();
    if (spin > 1e-6) { _bsAxis.copy(r.angVel).multiplyScalar(1 / spin); _bsSpin.setFromAxisAngle(_bsAxis, spin * dt); r.holder.quaternion.premultiply(_bsSpin).normalize(); }
    const p = r.holder.position;
    const gap = buildingShardGroundGap(r);
    if (r.vel.y <= 0 && gap <= 0) {
      p.y -= gap; // exact lowest rendered vertex meets the terrain
      const impact = -r.vel.y;
      if (impact > BUILD_SHARD_BOUNCE_MIN_IMPACT && r.age < 1.45) {
        r.vel.y = impact * BUILD_SHARD_BOUNCE;
        r.vel.x *= BUILD_SHARD_GROUND_FRICTION; r.vel.z *= BUILD_SHARD_GROUND_FRICTION; r.angVel.multiplyScalar(BUILD_SHARD_GROUND_SPIN_DAMPING);
      } else {
        // Low residual bounce: stop bouncing and let gravity's torque-like
        // topple the slab onto its broad face. No arbitrary-angle sleep.
        beginShardSettle(r);
      }
    }
    const lim = WORLD_SIZE / 2 - 2;
    if (Math.abs(p.x) > lim || Math.abs(p.z) > lim) { p.x = THREE.MathUtils.clamp(p.x, -lim, lim); p.z = THREE.MathUtils.clamp(p.z, -lim, lim); r.vel.x = 0; r.vel.z = 0; }
  }
}

const buildingShardsAPI = {
  get active() { return buildingShards; },
  get stats() { return { ...BUILD_SHARD_STATS, active: buildingShards.length }; },
  get config() { return { piecesPerBreak: BUILD_SHARD_COUNT, lifetimeSeconds: BUILD_SHARD_DURATION, gravity: BUILD_SHARD_GRAVITY, burst: { ...BUILD_SHARD_BURST } }; },
  breakById: (id) => { const p = BUILD.pieces.find((q) => q.id === id); if (!p) return false; removePiece(p); return true; },
};

function removePiece(piece, options = {}) {
  if (!piece || !BUILD.pieces.includes(piece)) return;
  const withDebris = options.debris !== false;
  const cascadeOptions = { ...options, stability: false };
  // Spawn the broken bits synchronously BEFORE removing the intact visuals so
  // the very next rendered frame shows the original replaced by its shards.
  if (withDebris) spawnBuildingShards(piece);
  // Anything deployed into/onto this piece goes with it.
  removeDeployablesOnHost(piece.id);
  // Stairs seated on a support die with it, before anything else goes.
  for (const p of BUILD.pieces.slice())
    if (p.d && p.d.sup === piece.id) removePiece(p, cascadeOptions);
  // Foundations carry everything attached to them: drop the dependents first.
  if (piece.type === 'foundation_sq' || piece.type === 'foundation_tri') {
    for (const p of BUILD.pieces.slice())
      if (p.fid === piece.id) removePiece(p, cascadeOptions);
  }
  buildGroup.remove(piece.group);
  for (const c of piece.colliders) removeCollider(c);
  for (const f of piece.floors) removeFloor(f);
  const idx = BUILD.pieces.indexOf(piece);
  if (idx >= 0) BUILD.pieces.splice(idx, 1);
  if (BUILD.level !== null && !BUILD.pieces.some((p) =>
      p.type === 'foundation_sq' || p.type === 'foundation_tri')) {
    BUILD.level = null;
  }
  if (MP && !applyingRemote) MP.publishBuildRemove(piece);
  // Everything still standing is a fresh structure now: re-evaluate support
  // and cascade-break pieces that slipped to zero/below (e.g. a floor whose
  // snapFloor anchor vanished but was not in the old explicit fid/sup tree).
  if (options.stability !== false && !stabilitySolving) recalculateBuildingStability();
}

// Remove the piece the crosshair is aimed at (within reach).
function removeAimed() {
  const ray = new THREE.Raycaster();
  ray.setFromCamera(CENTER_NDC, camera);
  const hits = ray.intersectObjects(buildGroup.children, true);
  for (const h of hits) {
    if (h.distance > BUILD_REACH) break;
    let obj = h.object;
    while (obj && obj.parent !== buildGroup) obj = obj.parent;
    for (const p of BUILD.pieces) {
      if (p.group === obj) {
        removePiece(p);
        return { ok: true };
      }
    }
  }
  return { ok: false };
}
