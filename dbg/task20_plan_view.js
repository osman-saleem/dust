// Task 20 regression probe: the held building-plan viewmodel must sit low in
// the right hand instead of covering the screen centre while placing pieces.
// It enters real build mode with key 2, measures the actual rendered blueprint
// vertices in 1280x720 and 2560x1217 viewports, compares against the old
// centre pose, checks the reticle-safe region and confirms other items/build
// mode are unaffected.
// Run: SHOT=1 node dbg/task20_plan_view.js   (expects http://localhost:8021)
const path = require('path');
const puppeteer = require('./virtual_input');
const { grantLegacyKit } = require('./probe_kit');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, tol) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok });
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 1800); } catch (e) { return String(detail); } })() : ''));
  };
  await page.goto(`${BASE}/index.html?room=plan_view_${Date.now()}&name=PlanTester`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.itemModels && window.__island.build', { timeout: 60000 });
  await sleep(500);
  // Base-game handoff: restore the historical 20-stack starter kit (axe in
  // hand, build plan on hotbar 2) as an explicit fixture.
  await grantLegacyKit(page);

  // Exact rendered-geometry bounds, not only a coarse bounding box. Every
  // blueprint vertex is projected through the live camera after sway/raise.
  await page.evaluate(() => {
    window.__planMeasure = () => {
      const isl = window.__island, g = isl.vmGroup, cam = isl.camera;
      const w = innerWidth, h = innerHeight;
      cam.updateMatrixWorld(true); g.updateMatrixWorld(true);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, vertices = 0, meshes = 0;
      const v = cam.position.clone();
      g.traverse((o) => {
        if (!o.isMesh || !o.geometry || !o.geometry.attributes || !o.geometry.attributes.position) return;
        meshes++;
        const pos = o.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).project(cam);
          vertices++;
          if (v.x < minX) minX = v.x; if (v.x > maxX) maxX = v.x;
          if (v.y < minY) minY = v.y; if (v.y > maxY) maxY = v.y;
        }
      });
      const px = (x) => +((x + 1) * 0.5 * w).toFixed(2);
      const py = (y) => +((1 - y) * 0.5 * h).toFixed(2);
      const left = px(minX), right = px(maxX), top = py(maxY), bottom = py(minY);
      const rect = (sel) => {
        const el = document.querySelector(sel), r = el.getBoundingClientRect(), cs = getComputedStyle(el);
        return { left: +r.left.toFixed(2), right: +r.right.toFixed(2), top: +r.top.toFixed(2), bottom: +r.bottom.toFixed(2),
          cx: +((r.left + r.right) / 2).toFixed(2), cy: +((r.top + r.bottom) / 2).toFixed(2), display: cs.display, visibility: cs.visibility };
      };
      const root = g.children[0];
      const modelRoot = root && root.userData && root.userData.isItemModel ? root : null;
      return {
        viewport: [w, h], px: { left, right, top, bottom, cx: +((left + right) / 2).toFixed(2), cy: +((top + bottom) / 2).toFixed(2), width: +(right - left).toFixed(2), height: +(bottom - top).toFixed(2) },
        ndc: { minX: +minX.toFixed(5), maxX: +maxX.toFixed(5), minY: +minY.toFixed(5), maxY: +maxY.toFixed(5) },
        vertices, meshes, vm: isl.vm, vmVisible: g.visible, selected: isl.inventory.selected,
        vmPos: g.position.toArray(), vmRot: g.rotation.toArray().slice(0, 3), fov: cam.fov,
        sway: { ...isl.vmSway.offset }, look: { x: isl.vmLookSway.x, y: isl.vmLookSway.y },
        buildMode: isl.build.mode, selectedPiece: isl.build.selectedPiece, ghostVisible: !!(isl.build.ghost && isl.build.ghost.visible),
        buildbarText: document.getElementById('buildbar').textContent.replace(/\s+/g, ' ').trim(),
        buildbar: rect('#buildbar'), hotbar: rect('#hotbar'), vitals: rect('#vitals'), crosshair: rect('#crosshair'), overlay: rect('#overlay'),
        locked: document.pointerLockElement === isl.renderer.domElement, soft: document.body.classList.contains('soft-locked'),
        builderScale: isl.itemModels.ITEM_VIEWMODEL_BUILDERS.build_plan.scale, modelScale: modelRoot ? modelRoot.scale.x : null,
        model: modelRoot ? { type: modelRoot.userData.modelType, item: modelRoot.userData.itemModel, rolls: modelRoot.userData.rolledEdges } : null,
      };
    };
  });

  // ---------- real player flow: click to start, press 2 to enter build mode ----------
  await page.bringToFront();
  await page.mouse.click(640, 360);
  await sleep(850);
  const started = await page.evaluate(() => ({ locked: document.pointerLockElement === window.__island.renderer.domElement, started: window.__island.started, vm: window.__island.vm, build: window.__island.build.mode }));
  await page.keyboard.press('Digit2');
  await sleep(1100); // raise animation + sway settle
  const pose = await page.evaluate(() => ({ rest: JSON.parse(JSON.stringify(window.__island.itemModels.ITEM_VIEWMODEL_POSES.build_plan.rest)) }));
  const a = await page.evaluate(() => window.__planMeasure());
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task20_plan_build_1280.png') });

  check('click starts gameplay and real key 2 equips the intact blueprint and enters placement mode',
    started.locked && started.started && started.vm === 'axe' && a.vm === 'build_plan' && a.vmVisible && a.selected === 1 &&
    a.meshes === 13 && a.model && a.model.type === 'rolled-blueprint' && a.model.rolls === 4 &&
    a.buildMode === 'build' && a.selectedPiece === 'foundation_sq' && a.ghostVisible && /valid/i.test(a.buildbarText) &&
    a.crosshair.display === 'block' && a.overlay.display === 'none' && a.buildbar.display === 'block',
    { started, vm: a.vm, selected: a.selected, meshes: a.meshes, vertices: a.vertices, model: a.model, buildMode: a.buildMode, piece: a.selectedPiece, ghost: a.ghostVisible, text: a.buildbarText, crosshair: a.crosshair.display, overlay: a.overlay.display, buildbar: a.buildbar.display });

  check('pose is lowered and right-shifted only: y -0.035 -> -0.29 and x 0.015 -> 0.32 at the same depth, same slight tilt',
    near(pose.rest.p[0], 0.32, 1e-12) && near(pose.rest.p[1], -0.29, 1e-12) && pose.rest.p[2] === -0.625 &&
    pose.rest.r[0] === -0.12 && pose.rest.r[1] === 0.015 && pose.rest.r[2] === -0.035 &&
    near(a.vmPos[0], 0.32, 1e-5) && near(a.vmPos[1], -0.29, 1e-5) && near(a.vmPos[2], -0.625, 1e-5) &&
    near(a.vmRot[0], -0.12, 1e-5) && near(a.vmRot[1], 0.015, 1e-5) && near(a.vmRot[2], -0.035, 1e-5),
    { rest: pose.rest, livePos: a.vmPos, liveRot: a.vmRot });

  // Old screen-centre rest pose, compared in the same live frame without
  // changing geometry, scale, rotation or anything persistent.
  const beforeAfter = await page.evaluate(() => {
    const isl = window.__island, g = isl.vmGroup;
    const savedPos = g.position.toArray(), savedRot = g.rotation.toArray().slice(0, 3);
    const now = window.__planMeasure();
    g.position.set(0.015, -0.035, -0.625); g.rotation.set(-0.12, 0.015, -0.035);
    const oldPose = window.__planMeasure();
    g.position.set(savedPos[0], savedPos[1], savedPos[2]); g.rotation.set(savedRot[0], savedRot[1], savedRot[2]);
    g.updateMatrixWorld(true);
    return { now, old: oldPose };
  });
  const oldP = beforeAfter.old.px, newP = beforeAfter.now.px, w = a.viewport[0], h = a.viewport[1];
  check('at 1280x720 the old centre pose covered the reticle, while the new pose clears an 80x80 px reticle-safe region',
    oldP.left < w / 2 && oldP.right > w / 2 && oldP.top < h / 2 && oldP.bottom > h / 2 &&
    !(newP.left < w / 2 + 40 && newP.right > w / 2 - 40 && newP.top < h / 2 + 40 && newP.bottom > h / 2 - 40),
    { old: oldP, now: newP, safeRegion: { left: w / 2 - 40, right: w / 2 + 40, top: h / 2 - 40, bottom: h / 2 + 40 } });

  check('at 1280x720 the blueprint is entirely below and to the right of the crosshair with a visible margin',
    newP.top >= h / 2 + 50 && newP.left >= w / 2 + 20 && newP.cx > 850 && newP.cx < 1000 && newP.cy > 560 && newP.right <= w - 80 &&
    newP.bottom > h && newP.top > a.crosshair.bottom && newP.left > a.crosshair.right,
    { blueprint: newP, crosshair: a.crosshair, viewport: [w, h], gapBelowReticle: +(newP.top - h / 2).toFixed(2), gapRightOfCentre: +(newP.left - w / 2).toFixed(2) });

  check('the actual rendered blueprint moved well down and right from the old pose (not just a tiny nudge)',
    newP.top - oldP.top > 150 && newP.left - oldP.left > 200 && newP.cx - oldP.cx > 200 && newP.cy - oldP.cy > 180 &&
    newP.width / oldP.width > 0.98 && newP.width / oldP.width < 1.03 && newP.height / oldP.height > 0.98 && newP.height / oldP.height < 1.08 &&
    a.modelScale === 0.90 && a.builderScale === 0.90 && a.fov === 72 &&
    near(a.sway.x, 0, 1e-4) && near(a.sway.y, 0, 1e-4) && near(a.look.x, 0, 1e-4) && near(a.look.y, 0, 1e-4),
    { old: oldP, now: newP, delta: { top: +(newP.top - oldP.top).toFixed(2), left: +(newP.left - oldP.left).toFixed(2), cx: +(newP.cx - oldP.cx).toFixed(2), cy: +(newP.cy - oldP.cy).toFixed(2) }, sizeRatio: { width: +(newP.width / oldP.width).toFixed(3), height: +(newP.height / oldP.height).toFixed(3) }, scale: { model: a.modelScale, builder: a.builderScale }, fov: a.fov, sway: a.sway, look: a.look });

  // The owner-reported wide view: 2560x1217 actual pixels.
  await page.setViewport({ width: 2560, height: 1217 });
  await sleep(800);
  const wide = await page.evaluate(() => window.__planMeasure());
  if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task20_plan_build_2560.png') });
  const wideVisibleAboveBar = Math.min(wide.px.bottom, wide.buildbar.top) - wide.px.top;
  check('in the wide 2560x1217 placement view the blueprint is entirely right of centre and at least 90 px below the reticle',
    wide.viewport[0] === 2560 && wide.viewport[1] === 1217 && wide.vm === 'build_plan' && wide.buildMode === 'build' && wide.ghostVisible &&
    wide.px.left >= 2560 / 2 + 30 && wide.px.top >= 1217 / 2 + 90 && wide.crosshair.cy === 608.5 && wide.px.top > wide.crosshair.bottom + 90 &&
    !(wide.px.left < 1360 && wide.px.right > 1200 && wide.px.top < 688.5 && wide.px.bottom > 528.5),
    { viewport: wide.viewport, blueprint: wide.px, crosshair: wide.crosshair, gapBelowReticle: +(wide.px.top - wide.crosshair.cy).toFixed(2), gapRightOfCentre: +(wide.px.left - wide.viewport[0] / 2).toFixed(2) });
  check('in the wide view the plan still shows a substantial top area above the placement bar and stays clear of the vitals HUD',
    wideVisibleAboveBar > 200 && wide.px.right < wide.vitals.left && wide.vitals.display === 'flex' && wide.px.cx > wide.viewport[0] * 0.65,
    { visibleAboveBuildbar: +wideVisibleAboveBar.toFixed(2), buildbar: wide.buildbar, blueprint: wide.px, vitals: wide.vitals });

  // ---------- common 1080p sanity + only the building plan changed ----------
  await page.setViewport({ width: 1920, height: 1080 });
  await sleep(650);
  const mid = await page.evaluate(() => window.__planMeasure());
  check('the same lower-right clearance holds at 1920x1080',
    mid.viewport[0] === 1920 && mid.viewport[1] === 1080 && mid.px.left > 960 && mid.px.top > 540 + 70 && mid.px.right < 1920 &&
    !(mid.px.left < 1000 && mid.px.right > 920 && mid.px.top < 580 && mid.px.bottom > 500),
    { blueprint: mid.px, crosshairExpected: [960, 540], viewport: mid.viewport });

  await page.setViewport({ width: 1280, height: 720 });
  await sleep(500);
  await page.keyboard.press('Digit1');
  await sleep(700);
  const axe = await page.evaluate(() => window.__planMeasure());
  check('switching back to the axe with key 1 leaves build mode, hides the placement bar/ghost and restores the normal tool HUD',
    axe.vm === 'axe' && axe.vmVisible && axe.selected === 0 && axe.buildMode === null && !axe.ghostVisible && axe.buildbar.display === 'none' && axe.crosshair.display === 'block' && axe.locked === true && axe.overlay.display === 'none',
    { vm: axe.vm, selected: axe.selected, buildMode: axe.buildMode, ghost: axe.ghostVisible, buildbar: axe.buildbar.display, crosshair: axe.crosshair.display, locked: axe.locked, overlay: axe.overlay.display });

  await page.keyboard.press('Digit2');
  await sleep(1000);
  const again = await page.evaluate(() => window.__planMeasure());
  check('re-equipping the building plan returns to the same lowered, cleared pose and placement preview on 1280x720',
    again.vm === 'build_plan' && again.buildMode === 'build' && again.ghostVisible && near(again.vmPos[0], 0.32, 1e-5) && near(again.vmPos[1], -0.29, 1e-5) &&
    again.px.top >= 360 + 50 && again.px.left >= 640 + 20 && again.px.right <= 1200,
    { vm: again.vm, pos: again.vmPos, px: again.px, ghost: again.ghostVisible, mode: again.buildMode });

  check('no console or page errors during placement, resizes, holstering and re-equipping', errs.length === 0, errs.slice(0, 5));

  const failures = checks.filter((c) => !c.ok).length;
  console.log((failures === 0 ? 'ALL PASS ' : failures + ' FAILURES ') + (checks.length - failures) + '/' + checks.length);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
