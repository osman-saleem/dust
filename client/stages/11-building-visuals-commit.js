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
    // rails per flight over an open gap underneath, plus the landing slab â€”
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
  buildGroup.add(piece.group);
  BUILD.pieces.push(piece);
  if ((d.type === 'foundation_sq' || d.type === 'foundation_tri') && BUILD.level === null) {
    BUILD.level = d.top;
  }
  if (MP && !applyingRemote) MP.publishBuildAdd(piece);
  return { ok: true, piece };
}

function removePiece(piece) {
  // Anything deployed into/onto this piece goes with it.
  removeDeployablesOnHost(piece.id);
  // Stairs seated on a support die with it, before anything else goes.
  for (const p of BUILD.pieces.slice())
    if (p.d && p.d.sup === piece.id) removePiece(p);
  // Foundations carry everything attached to them: drop the dependents first.
  if (piece.type === 'foundation_sq' || piece.type === 'foundation_tri') {
    for (const p of BUILD.pieces.slice())
      if (p.fid === piece.id) removePiece(p);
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

