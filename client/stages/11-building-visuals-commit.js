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
  const addMesh = (geo, mat, sx, sy, sz, x, y, z, ry) => {
    const mesh = new THREE.Mesh(geo, ghost ? buildGhostMat : mat);
    mesh.scale.set(sx, sy, sz);
    mesh.position.set(x, y, z);
    if (ry) mesh.rotation.y = ry;
    group.add(mesh);
    return mesh;
  };

  if (t === 'foundation_sq' || t === 'foundation_tri') {
    const h = d.top - d.bottom;
    if (t === 'foundation_sq') {
      addMesh(unitBox, buildMatStone, BUILD_CELL, h, BUILD_CELL, d.cx, (d.top + d.bottom) / 2, d.cz, d.yaw);
    } else {
      addMesh(TRI_GEO, buildMatStone, 1, h, 1, d.x, d.bottom, d.z, -d.yaw);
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
        const c = Object.assign({ t: 5, poly: d.poly }, sideCol);
        addCollider(c); colliders.push(c);
      }
    }
    if (!ghost) {
      // Masonry detail: alternating dressed capstone blocks around every side,
      // mortar joints on the top paving, and radial inlays on triangle slabs.
      const det = addBuildDetail(group, t === 'foundation_sq' ? d.cx : d.x, d.bottom, t === 'foundation_sq' ? d.cz : d.z, t === 'foundation_sq' ? d.yaw : -d.yaw);
      const h = d.top - d.bottom;
      const capMats = [buildMatStoneL, buildMatStone, buildMatStoneL, buildMatStoneD];
      if (t === 'foundation_sq') {
        for (let s = 0; s < 4; s++) {
          const sg = new THREE.Group(); sg.rotation.y = s * Math.PI / 2; det.add(sg);
          for (let i = 0; i < 4; i++) {
            bdBox(sg, 0.705, 0.175, 0.07, -1.11 + i * 0.74, h - 0.105, 1.502, capMats[(i + s) % 4]);
            bdRivet(sg, -1.11 + i * 0.74 + 0.27, h - 0.105, 1.539, 0.024, 0.024, 0.012, buildMatStoneD);
          }
        }
        // Top paving grout joints (8 mm relief only, walkable as before).
        for (const u of [-0.75, 0, 0.75]) {
          bdBox(det, 0.03, 0.008, 2.88, u, h + 0.004, 0, buildMatMortar);
          bdBox(det, 2.88, 0.008, 0.03, 0, h + 0.004, u, buildMatMortar);
        }
      } else {
        const pts = triLocalPoly(0);
        for (let k = 0; k < 3; k++) {
          const a = pts[k], b = pts[(k + 1) % 3], dx = b[0] - a[0], dz = b[1] - a[1];
          const midx = (a[0] + b[0]) / 2 * 0.9746, midz = (a[1] + b[1]) / 2 * 0.9746;
          bdBox(det, 2.90, 0.175, 0.07, midx, h - 0.105, midz, capMats[k], 0, Math.atan2(-dz, dx), 0);
          for (let j = 0; j < 3; j++) bdRivet(det, midx + (dx / 3) * (j - 1), h - 0.105, midz + (dz / 3) * (j - 1), 0.024, 0.024, 0.014, buildMatStoneD, Math.atan2(-dz, dx));
          const vx = pts[k][0], vz = pts[k][1];
          bdBox(det, TRI_R * 0.70, 0.008, 0.032, vx * 0.47, h + 0.004, vz * 0.47, buildMatMortar, 0, Math.atan2(-vz, vx), 0);
        }
        bdRivet(det, 0, h + 0.008, 0, 0.11, 0.016, 0.11, buildMatStoneD);
      }
    }
    return;
  }

  if (t === 'wall' || t === 'wall_window' || t === 'wall_doorway') {
    const yaw = d.yaw, cs = Math.cos(yaw), sn = Math.sin(yaw);
    const [mx, mz] = d.mid;
    const base = d.base, top = d.base + WALL_H;
    const segs = [];
    if (t === 'wall') {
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
        if (t === 'wall') {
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
        const c = { t: 5, poly: d.poly, ...slabCol };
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

// Read-only summary of the detailed building-piece models for browser probes.
function describeBuildPiece(piece) {
  const g = piece.group, det = g.userData.buildDetail;
  const direct = g.children.filter((c) => c.isMesh);
  const detail = [];
  if (det) det.traverse((o) => { if (o.isMesh) detail.push(o); });
  return {
    type: piece.type, id: piece.id,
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
const STABILITY_LINK = { wall: 0.95, wall_window: 0.90, wall_doorway: 0.88, floor_sq: 0.90, floor_tri: 0.80, stairs: 0.85, l_stairs: 0.82, u_stairs: 0.80 };
const STABILITY_LOAD = { wall: 0.050, wall_window: 0.055, wall_doorway: 0.060, floor_sq: 0.024, floor_tri: 0.012, stairs: 0.055, l_stairs: 0.065, u_stairs: 0.075 };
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
    type: d.type, id: BUILD.nextId++, fid: d.fid, yaw: d.yaw, e: d.e,
    poly: d.poly, minY: d.minY, maxY: d.maxY, d,
    group: new THREE.Group(), meshes: [], colliders: [], floors: [],
  };
  if (d.x != null) { piece.x = d.x; piece.z = d.z; }
  buildPieceInto(d, piece.group, piece.colliders, piece.floors, false);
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
  piece.group.updateMatrixWorld(true);
  // Gather triangles (world-space) with their original material.
  const sources = [];
  let minX = Infinity, minY = Infinity, minZ = Infinity, maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  piece.group.traverse((mesh) => {
    if (!mesh.isMesh || !mesh.geometry || !mesh.geometry.attributes || !mesh.geometry.attributes.position) return;
    if (mesh.visible === false) return;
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
