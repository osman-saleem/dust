// Base-game prerequisites real-Edge browser probe: starter Rock + Torch, the
// shared tool table (rock / stone axe / stone pickaxe vs metal), tree/log/node
// eligibility, exact per-hit integer yields, swing cadences, torch local +
// remote light and the held viewmodels.
//
// Run against an ISOLATED server on a non-8021 port with its own state file:
//   $env:DUST_STATE_FILE='.qwen/scratch/probe-tools/state.json'; node server.js 8162
//   BASE_URL=http://localhost:8162 node dbg/base_game_tools_torch_browser.js
//   BASE_URL=http://localhost:8162 SHOT=1 node dbg/base_game_tools_torch_browser.js
//
// SHOT=1 writes exactly three screenshots next to this probe:
//   base_game_tools_viewmodels.png       2x2 contact sheet (rock / stone axe /
//                                         stone pickaxe / torch at rest)
//   base_game_torch_lit_night.png         first-person lit torch at night
//   base_game_torch_remote_observer.png   second player's view of the lit torch
//
// Fixtures are created through the real client/server paths: /spawnnode and
// /spawntree over __island.multiplayer.sendChat (operator loopback) place the
// harvest targets in clear pads picked from the deterministic world; inventory
// tools and gathered totals are driven through __island.addItem/selectHotbar and
// the real swing/chopHit/pickaxeHit/rockHit paths. Real Edge pointer-lock input
// is used for held-LMB swings, right-click torch toggles and the torch left-click
// /bow/hammer-wheel checks.
'use strict';
const path = require('path');
const puppeteer = require('./virtual_input');
const RULES = require('../shared/game-rules');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = (process.env.BASE_URL || 'http://localhost:8021').replace(/\/+$/, '');
const ROOM = 'bg_tools_torch_' + Date.now();
const URL0 = BASE + '/index.html?room=' + encodeURIComponent(ROOM);
const SHOT = process.env.SHOT === '1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, tol) => typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) <= tol;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const eqArr = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);
const sched = (tool, total, hits = 14) => Array.from({ length: hits }, (_, i) => RULES.toolYieldForHit(tool, total, hits, i + 1));
const sum = (arr) => arr.reduce((a, b) => a + b, 0);

const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  let extra = '';
  if (detail !== undefined) {
    try { extra = ' | ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)).slice(0, 1500); } catch (e) { extra = ' | ' + String(detail); }
  }
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : extra));
}

const SHOT_FILES = ['base_game_tools_viewmodels.png', 'base_game_torch_lit_night.png', 'base_game_torch_remote_observer.png'];

(async () => {
  let browser = null;
  const errors = [];
  let A = null, B = null;
  try {
    browser = await puppeteer.launch({
      executablePath: EDGE, headless: 'shell', protocolTimeout: 420000,
      args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
    });
    const watch = (page, tag) => {
      page.on('console', (m) => { if (m.type() === 'error') errors.push(tag + ': ' + m.text()); });
      page.on('pageerror', (e) => errors.push(tag + ' PAGEERROR ' + e.message));
    };
    A = await browser.newPage();
    await A.setViewport({ width: 1280, height: 720 });
    watch(A, 'A');
    await A.goto(URL0, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await A.waitForFunction('window.__island && window.__island.multiplayer && window.__island.multiplayer.online === true', { timeout: 120000 });
    await sleep(700);

    // Install shared page-side helpers used by every fixture.
    await A.evaluate(() => {
      const I = window.__island;
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      window.__bgProbe = {
        sleep,
        sum(id) { return I.inventory.slots.reduce((a, s) => a + (s && s.id === id ? s.count : 0), 0); },
        setInv(rows) {
          const inv = I.inventory.slots;
          for (let i = 0; i < inv.length; i++) inv[i] = null;
          for (const [id, n] of rows) I.addItem(id, n);
          I.inventory.selectHotbar(0);
          return I.vm;
        },
        setTool(tool) { return window.__bgProbe.setInv([[tool, 1]]); },
        aimAtNode(n) {
          const e = I.camera.position;
          const dx = n.mesh.position.x - e.x, dy = n.mesh.position.y - e.y, dz = n.mesh.position.z - e.z;
          I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
        },
        warpPad(p) { I.warp(p.px, p.pz); I.setYaw(0); I.setPitch(-0.62); I.player.vel.set(0, 0, 0); I.tick(0.001); },
        // Wait out any previous swing/cooldown, then start a fresh swing and
        // snapshot the state synchronously right after startSwing() set cooldown.
        async swingNow() {
          for (let i = 0; i < 200 && (I.swingState.cooldown > 0 || I.swingState.t >= 0); i++) await sleep(25);
          const t0 = performance.now();
          const started = I.swing();
          return { started, sw0: { ...I.swingState, pose: !!I.swingState.pose }, t0 };
        },
      };
    });

    const spawnInfo = await A.evaluate(() => {
      const p = window.__island.player.pos;
      const m = window.__island.multiplayer;
      return { pos: p.toArray(), id: m.id, operator: m.operator, room: m.room };
    });
    const spawnPos = { x: spawnInfo.pos[0], z: spawnInfo.pos[2] };

    // ---------------------------------------------------------------------
    // 1. Starter kit, shared rule table, eligibility matrix & swing poses
    // ---------------------------------------------------------------------
    const starter = await A.evaluate(() => {
      const I = window.__island, T = I.torch;
      const inv = I.inventory.slots.map((s, i) => (s ? { i, id: s.id, count: s.count } : null)).filter(Boolean);
      let meshCount = 0, meshNames = [];
      I.vmGroup.traverse((o) => { if (o.isMesh) { meshCount++; if (meshNames.length < 8 && o.name) meshNames.push(o.name); } });
      return {
        inv, selected: I.inventory.selected, vm: I.vm, vmVisible: I.vmGroup.visible, vmChildren: I.vmGroup.children.length, meshCount, meshNames,
        torch: T ? { lit: T.lit, radius: T.radius, poolSize: T.poolSize, poolLen: T.pool.length, poolUuids: T.pool.map((l) => l.uuid), intensities: T.pool.map((l) => l.intensity), distances: T.pool.map((l) => l.distance), localMesh: T.localMesh, localIntensity: T.localIntensity, litLights: T.litLights, published: T.published, local: T.intensities.local } : null,
      };
    });
    check('starter kit: exactly Rock in hotbar slot 0 (selected/held) + Torch in slot 1; rock viewmodel built and visible; torch starts off with no mesh and dark 8-light pool',
      starter.inv.length === 2 && starter.inv[0].i === 24 && starter.inv[0].id === 'rock' && starter.inv[0].count === 1 &&
      starter.inv[1].i === 25 && starter.inv[1].id === 'torch' && starter.inv[1].count === 1 &&
      starter.selected === 0 && starter.vm === 'rock' && starter.vmVisible && starter.meshCount >= 5 &&
      starter.torch && starter.torch.lit === false && starter.torch.localMesh === null && starter.torch.localIntensity === 0 &&
      starter.torch.litLights === 0 && starter.torch.poolSize === 8 && starter.torch.poolLen === 8 &&
      starter.torch.radius === 12 && starter.torch.distances.every((d) => d === 12) && starter.torch.intensities.every((v) => v === 0) &&
      starter.torch.published === false,
      starter);

    const config = await A.evaluate(() => {
      const I = window.__island, R = I.rules;
      const tools = ['axe', 'pickaxe', 'stone_axe', 'stone_pickaxe', 'rock', 'hammer'];
      const table = {};
      for (const t of tools) table[t] = JSON.parse(JSON.stringify(R.TOOL_TABLE[t]));
      const intervals = {};
      for (const t of ['axe', 'pickaxe', 'stone_axe', 'stone_pickaxe', 'rock']) {
        intervals[t] = { tree: R.toolSwingInterval(t, 'tree'), log: R.toolSwingInterval(t, 'log'), node: R.toolSwingInterval(t, 'node') };
      }
      const yields = { stone_axeTree: R.toolYieldTotal('stone_axe', 1000), rockTree: R.toolYieldTotal('rock', 1000), stone_pickNode: R.toolYieldTotal('stone_pickaxe', 1000), rockNode: R.toolYieldTotal('rock', 1000), pickNode: R.toolYieldTotal('pickaxe', 1000) };
      const elig = {};
      for (const t of tools) elig[t] = { tree: R.toolCanHarvest(t, 'tree'), log: R.toolCanHarvest(t, 'log'), node: R.toolCanHarvest(t, 'node') };
      const animKeys = Object.keys(I.swingAnimKeys);
      const poseAt = {};
      const missing = [];
      for (const t of tools) {
        poseAt[t] = [];
        for (const u of [0, 0.12, 0.25, 0.48, 0.5, 0.75, 1]) {
          const p = I.swingPoseAt(t, u);
          if (!p || !Array.isArray(p.p) || p.p.length !== 3 || !Array.isArray(p.r) || p.r.length !== 3 || !Array.isArray(p.s) || p.s.length !== 3 ||
              !p.p.every(Number.isFinite) || !p.r.every(Number.isFinite) || !p.s.every(Number.isFinite)) missing.push(t + '@' + u);
          else poseAt[t].push(p);
        }
      }
      const alias = {};
      for (const u of [0.12, 0.48, 0.75]) {
        // Stone-tier tools reuse the exact metal silhouette; the rock drives the
        // axe-like arc through its own 0.48 impact envelope, so it gets its own
        // valid poses rather than being byte-identical to the axe.
        alias['stone_axe=' + u] = JSON.stringify(I.swingPoseAt('stone_axe', u)) === JSON.stringify(I.swingPoseAt('axe', u));
        alias['stone_pickaxe=' + u] = JSON.stringify(I.swingPoseAt('stone_pickaxe', u)) === JSON.stringify(I.swingPoseAt('pickaxe', u));
      }
      // The rock reuses the axe arc through its own 0.48 impact envelope: its
      // contact pose is the exact axe hit pose, not a copy at the same progress.
      alias.rockHitPose = JSON.stringify(I.swingPoseAt('rock', 0.48)) === JSON.stringify(I.swingPoseAt('axe', 0.5));
      // u=0 is the exact rest pose; u=1 has recovered to it within the tiny
      // residual impact buzz (< 0.2 mm) - far below a missing pose or a snap.
      const restMatch = (() => { const a = I.swingPoseAt('axe', 0), b = I.swingPoseAt('axe', 1); return !!(a && b && a.p.every((v, i) => Math.abs(v - b.p[i]) < 5e-4) && a.r.every((v, i) => Math.abs(v - b.r[i]) < 5e-4)); })();
      return { table, intervals, yields, elig, animKeys, missing, alias, restMatch, rulesTable: JSON.parse(JSON.stringify(R.TOOL_TABLE)) };
    });
    const sharedTable = {};
    for (const t of ['axe', 'pickaxe', 'stone_axe', 'stone_pickaxe', 'rock', 'hammer']) sharedTable[t] = JSON.parse(JSON.stringify(RULES.TOOL_TABLE[t]));
    check('shared tool table: SWING_CFG + TOOL_TABLE carry rock/stone_axe/stone_pickaxe and match shared/game-rules.js exactly (rock 1.4 s tree/log -> 2.1 s node; stone axe 0.8 s; stone pickaxe 1.2 s; axe 1.0 s / pickaxe 1.5 s / hammer 0.6 s unchanged; yields 1000/750/500)',
      same(config.table, sharedTable) &&
      config.intervals.axe.tree === 1.0 && config.intervals.axe.node === 1.0 &&
      config.intervals.pickaxe.node === 1.5 && config.intervals.pickaxe.tree === 1.5 &&
      config.intervals.stone_axe.tree === 0.8 && config.intervals.stone_axe.log === 0.8 && config.intervals.stone_axe.node === 0.8 &&
      config.intervals.stone_pickaxe.node === 1.2 && config.intervals.stone_pickaxe.tree === 1.2 &&
      config.intervals.rock.tree === 1.4 && config.intervals.rock.log === 1.4 && config.intervals.rock.node === 2.1 &&
      config.yields.stone_axeTree === 750 && config.yields.rockTree === 500 && config.yields.stone_pickNode === 750 && config.yields.rockNode === 500 && config.yields.pickNode === 1000 &&
      config.table.rock.interval === 1.4 && config.table.rock.intervals.node === 2.1,
      { intervals: config.intervals, yields: config.yields });

    check('tool eligibility matrix: rock -> tree/log/node; stone axe -> tree/log only; stone pickaxe -> node only; metal axe -> tree/log; metal pickaxe -> node; hammer -> none',
      same(config.elig.rock, { tree: true, log: true, node: true }) &&
      same(config.elig.stone_axe, { tree: true, log: true, node: false }) &&
      same(config.elig.stone_pickaxe, { tree: false, log: false, node: true }) &&
      same(config.elig.axe, { tree: true, log: true, node: false }) &&
      same(config.elig.pickaxe, { tree: false, log: false, node: true }) &&
      same(config.elig.hammer, { tree: false, log: false, node: false }),
      config.elig);

    check('no missing tool animations: SWING_ANIM keys cover axe/pickaxe/hammer/stone_axe/stone_pickaxe/rock; swingPoseAt(tool,u) returns a finite p/r/s pose at 7 progress samples for all six; stone tools match their metal silhouettes, the rock contact pose is the axe hit pose, and u=0 is the rest pose that u=1 recovers to',
      ['axe', 'pickaxe', 'hammer', 'stone_axe', 'stone_pickaxe', 'rock'].every((k) => config.animKeys.includes(k)) &&
      config.missing.length === 0 &&
      Object.values(config.alias).every(Boolean) && config.restMatch === true,
      { animKeys: config.animKeys, missing: config.missing, alias: config.alias });

    // Viewmodel builders for all four new held items (metal originals as reference
    // so the stone tier can be shown to keep the same silhouette/wood haft with a
    // genuinely different stone head palette).
    const vmBuild = {};
    for (const tool of ['axe', 'stone_axe', 'pickaxe', 'stone_pickaxe', 'rock', 'torch']) {
      vmBuild[tool] = await A.evaluate(async (id) => {
        const I = window.__island, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const inv = I.inventory.slots; for (let i = 0; i < inv.length; i++) inv[i] = null;
        I.addItem(id, 1); I.inventory.selectHotbar(0); await sleep(320);
        const g = I.vmGroup, root = g.children[0];
        let meshes = 0; const colors = new Set(); const vertexColors = [];
        if (root) root.traverse((o) => {
          if (!o.isMesh) return;
          meshes++;
          if (o.material && o.material.color) colors.add('#' + o.material.color.getHexString());
          const attr = o.geometry && o.geometry.attributes && o.geometry.attributes.color;
          if (attr && attr.count && o.material && o.material.vertexColors) { const a = []; for (let i = 0; i < Math.min(attr.count, 2); i++) a.push([attr.getX(i), attr.getY(i), attr.getZ(i)].map((v) => Math.round(v * 255))); vertexColors.push(a); }
        });
        const ud = root && root.userData ? root.userData : {};
        return { id, vm: I.vm, visible: g.visible, meshes, colors: [...colors], vertexColors, hasTorchUD: !!(ud.torch && ud.torch.flame && ud.torch.ember), flameVisible: ud.torch && ud.torch.flame ? ud.torch.flame.visible : null, isItemModel: !!ud.isItemModel, modelName: root ? root.name : null };
      }, tool);
    }
    const hasCol = (t, c) => vmBuild[t].colors.includes(c);
    check('held viewmodels: rock (5-mesh cobble), stone axe and stone pickaxe (same 7/10-mesh silhouettes + wood haft as the metal tools, distinct warm stone-grey head palette) and torch (18 meshes, userData.torch.ember/flame hidden at rest) all build through the existing vmGroup pipeline',
      ['axe', 'stone_axe', 'pickaxe', 'stone_pickaxe', 'rock', 'torch'].every((k) => vmBuild[k].vm === k && vmBuild[k].visible === true && vmBuild[k].meshes >= 5) &&
      vmBuild.rock.meshes === 5 && vmBuild.rock.isItemModel === true && vmBuild.rock.modelName === 'rock-tool-model' &&
      vmBuild.stone_axe.meshes === vmBuild.axe.meshes && hasCol('stone_axe', '#e8dabc') && hasCol('axe', '#b7ab9e') && !hasCol('axe', '#e8dabc') &&
      vmBuild.stone_pickaxe.meshes === vmBuild.pickaxe.meshes && hasCol('stone_pickaxe', '#e0d2b6') && hasCol('pickaxe', '#9cabb5') && hasCol('stone_pickaxe', '#a4693d') && hasCol('pickaxe', '#a4693d') &&
      vmBuild.torch.meshes === 18 && vmBuild.torch.hasTorchUD === true && vmBuild.torch.flameVisible === false && vmBuild.torch.isItemModel === true && vmBuild.torch.modelName === 'torch-held-model',
      { axe: vmBuild.axe.meshes, stoneAxe: vmBuild.stone_axe.meshes, pickaxe: vmBuild.pickaxe.meshes, stonePickaxe: vmBuild.stone_pickaxe.meshes, rock: { meshes: vmBuild.rock.meshes, isItemModel: vmBuild.rock.isItemModel, modelName: vmBuild.rock.modelName }, torch: { meshes: vmBuild.torch.meshes, hasTorchUD: vmBuild.torch.hasTorchUD, flameVisible: vmBuild.torch.flameVisible, isItemModel: vmBuild.torch.isItemModel }, stoneColors: vmBuild.stone_axe.colors, metalColors: vmBuild.axe.colors });

    // ---------------------------------------------------------------------
    // 2. Real pointer lock, then plan clear pads and spawn fixtures
    // ---------------------------------------------------------------------
    await A.mouse.click(640, 360);
    await sleep(550);
    let lock = await A.evaluate(() => ({ locked: document.pointerLockElement !== null, control: hasPointerControl(), started: window.__island.started }));
    if (!lock.control) {
      await A.evaluate(() => window.__island.inventory.setLocked(true));
      lock = { ...lock, fallback: true };
      await sleep(150);
    }

    const padPlan = await A.evaluate(() => {
      const I = window.__island;
      const trees = I.trees.filter((t) => t.state === 'alive');
      const logs = I.colliders.filter((c) => c.tag === 'log' && c.alive);
      const nodes = I.resourceNodes.filter((n) => n.alive);
      const yaw = 0, pitch = -0.62, cp = Math.cos(pitch), sp = Math.sin(pitch);
      const segDist = (px, pz, ax, az, bx, bz) => {
        const vx = bx - ax, vz = bz - az, wx = px - ax, wz = pz - az;
        const t = Math.max(0, Math.min(1, (wx * vx + wz * vz) / (vx * vx + vz * vz || 1)));
        return Math.hypot(px - (ax + vx * t), pz - (az + vz * t));
      };
      const rayTarget = (px, pz) => {
        const eyeY = I.sampleTerrain(px, pz) + 1.7, dx = -Math.sin(yaw) * cp, dy = sp, dz = -Math.cos(yaw) * cp;
        for (let s = 0.1; s <= 6; s += 0.01) {
          const x = px + dx * s, z = pz + dz * s, y = eyeY + dy * s;
          if (y <= I.sampleTerrain(x, z)) return { x, z, y, s };
        }
        return null;
      };
      const rows = [];
      for (let pz = 20; pz <= 80; pz += 6) {
        for (let px = 28; px <= 150; px += 8) {
          if (I.sampleTerrain(px, pz) < 3) continue;
          const tg = rayTarget(px, pz);
          if (!tg || tg.y < 3 || tg.s < 1.2 || tg.s > 3.4) continue;
          let minTree = 1e9, segTree = 1e9, minLog = 1e9, minNode = 1e9, minStatic = 1e9, padStatic = 1e9;
          for (const t of trees) {
            const r = t.col ? t.col.r : 1.5;
            const d = Math.hypot(t.base.x - tg.x, t.base.z - tg.z); if (d < minTree) minTree = d;
            const ds = segDist(t.base.x, t.base.z, px, pz, tg.x, tg.z) - r; if (ds < segTree) segTree = ds;
          }
          for (const c of logs) { const rad = Math.max(c.r0, c.r1); const d = Math.hypot(c.x - tg.x, c.z - tg.z) - rad; if (d < minLog) minLog = d; }
          for (const n of nodes) { const d = Math.hypot(n.x - tg.x, n.z - tg.z); if (d < minNode) minNode = d; }
          for (const c of I.colliders) {
            if (c.tag === 'log' || c.tag === 'branch' || c.resource) continue;
            const rad = c.r || c.radius || 1.2;
            const d = Math.hypot(c.x - tg.x, c.z - tg.z) - rad; if (d < minStatic) minStatic = d;
            const pd = Math.hypot(c.x - px, c.z - pz) - rad; if (pd < padStatic) padStatic = pd;
            const sd = segDist(c.x, c.z, px, pz, tg.x, tg.z) - rad; if (sd < minStatic) minStatic = sd;
          }
          if (minTree < 9 || segTree < 2.0 || minLog < 7 || minNode < 8 || minStatic < 6 || padStatic < 4.5) continue;
          rows.push({ px, pz, tx: +tg.x.toFixed(3), tz: +tg.z.toFixed(3), ty: +tg.y.toFixed(3), off: +tg.s.toFixed(2), score: Math.min(minTree, minNode, minLog, minStatic) });
        }
      }
      rows.sort((a, b) => b.score - a.score || a.px - b.px || a.pz - b.pz);
      const chosen = [];
      for (const r of rows) {
        if (chosen.length >= 13) break;
        if (chosen.every((c) => Math.hypot(c.px - r.px, c.pz - r.pz) >= 9 && Math.hypot(c.tx - r.tx, c.tz - r.tz) >= 6)) chosen.push(r);
      }
      return { chosen, candidates: rows.length };
    });
    const nodePads = padPlan.chosen.slice(0, 9);
    const treePads = padPlan.chosen.slice(9, 13);

    async function aimAtPad(pad) {
      await A.evaluate(async (p) => { const I = window.__island; I.warp(p.px, p.pz); I.setYaw(0); I.setPitch(-0.62); I.player.vel.set(0, 0, 0); I.tick(0.001); await new Promise((r) => setTimeout(r, 260)); }, pad);
    }
    async function spawnNodeFor(kind, pad) {
      await aimAtPad(pad);
      const sent = await A.evaluate((k) => window.__island.multiplayer.sendChat('/spawnnode ' + k), kind);
      let node = null;
      for (let i = 0; i < 60 && !node; i++) {
        await sleep(70);
        node = await A.evaluate(({ kind, pad }) => {
          const I = window.__island;
          const n = I.resourceNodes.find((q) => q.dynamic && q.type === kind && q.alive && Math.hypot(q.x - pad.tx, q.z - pad.tz) < 3.0);
          return n ? { id: n.id, x: n.x, y: n.y, z: n.z, health: n.health, maxHealth: n.maxHealth, off: +Math.hypot(n.x - pad.px, n.z - pad.pz).toFixed(2), msg: (I.multiplayer.chat.messages[I.multiplayer.chat.messages.length - 1] || {}).text || '' } : null;
        }, { kind, pad });
      }
      return { sent, node };
    }
    async function spawnPineFor(pad) {
      await aimAtPad(pad);
      const sent = await A.evaluate(() => window.__island.multiplayer.sendChat('/spawntree pine'));
      let tree = null;
      for (let i = 0; i < 60 && !tree; i++) {
        await sleep(70);
        tree = await A.evaluate(({ pad }) => {
          const I = window.__island;
          const t = I.trees.find((q) => q.dynamic && q.sp === 0 && q.state === 'alive' && Math.hypot(q.base.x - pad.tx, q.base.z - pad.tz) < 3.0);
          return t ? { index: t.netIndex, x: t.base.x, y: t.base.y, z: t.base.z, scale: t.scale, r: t.col ? t.col.r : null, health: t.health, msg: (I.multiplayer.chat.messages[I.multiplayer.chat.messages.length - 1] || {}).text || '' } : null;
        }, { pad });
      }
      return { sent, tree };
    }

    const nodeSlotDefs = [
      ['stonePick', 'stone', 0], ['stoneStone', 'stone', 1], ['stoneRock', 'stone', 2],
      ['metalPick', 'metal', 3], ['metalStone', 'metal', 4], ['metalRock', 'metal', 5],
      ['sulfurPick', 'sulfur', 6], ['sulfurStone', 'sulfur', 7], ['sulfurRock', 'sulfur', 8],
    ];
    const nodeSpawns = {}; let spawnFail = null;
    for (const [key, kind, padIdx] of nodeSlotDefs) {
      const r = await spawnNodeFor(kind, nodePads[padIdx]);
      if (!r.sent || !r.node) { spawnFail = { at: key, kind, pad: nodePads[padIdx], r }; break; }
      nodeSpawns[key] = r.node;
    }
    const treeKeys = ['mixed', 'axe', 'stoneAxe', 'rock'];
    const treeSpawns = {};
    if (!spawnFail) {
      for (let k = 0; k < 4 && !spawnFail; k++) {
        const r = await spawnPineFor(treePads[k]);
        if (!r.sent || !r.tree) { spawnFail = { at: 'tree:' + treeKeys[k], pad: treePads[k], r }; break; }
        treeSpawns[treeKeys[k]] = r.tree;
      }
    }
    check('fixture: planned 13 clear pads (9 node, 4 pine) in the deterministic world and materialised them through operator /spawnnode + /spawntree chat; all 9 nodes are live 14/14 and all 4 pine trees alive 20/20',
      !spawnFail && padPlan.chosen.length === 13 &&
      nodeSlotDefs.every(([key, kind]) => nodeSpawns[key] && nodeSpawns[key].health === 14 && nodeSpawns[key].maxHealth === 14 && nodeSpawns[key].id.startsWith(kind + '-')) &&
      treeKeys.every((k) => treeSpawns[k] && treeSpawns[k].health === 20 && treeSpawns[k].scale === 5 && treeSpawns[k].r === 1.5) &&
      (await A.evaluate(() => ({ nodes: window.__island.resourceNodes.filter((n) => n.dynamic).length, trees: window.__island.trees.filter((t) => t.dynamic && t.state === 'alive').length }))).nodes === 9 &&
      (await A.evaluate(() => window.__island.trees.filter((t) => t.dynamic && t.state === 'alive').length)) === 4,
      { spawnFail, padPlan: padPlan.chosen, nodeSpawns, treeSpawns });

    if (spawnFail) throw new Error('fixture spawn failed: ' + JSON.stringify(spawnFail).slice(0, 500));

    await A.evaluate(({ nodes, trees }) => {
      const I = window.__island;
      window.__nodes = {};
      for (const [k, id] of Object.entries(nodes)) window.__nodes[k] = I.resourceNodes.find((q) => q.id === id);
      window.__trees = {};
      for (const [k, idx] of Object.entries(trees)) window.__trees[k] = I.trees.find((q) => q.netIndex === idx);
    }, { nodes: Object.fromEntries(nodeSlotDefs.map(([key]) => [key, nodeSpawns[key].id])), trees: Object.fromEntries(treeKeys.map((k) => [k, treeSpawns[k].index])) });

    // ---------------------------------------------------------------------
    // 3. Resource nodes: eligibility no-ops, exact per-hit yields, cadences
    // ---------------------------------------------------------------------
    const stonePick = await A.evaluate(async ({ pad }) => {
      const P = window.__bgProbe, I = window.__island, sleep = P.sleep;
      const n = window.__nodes.stonePick;
      P.warpPad(pad); await sleep(260); P.aimAtNode(n); await sleep(300);
      const out = { noops: {}, pickaxe: null, aimDist: +Math.hypot(n.mesh.position.x - I.camera.position.x, n.mesh.position.y - I.camera.position.y, n.mesh.position.z - I.camera.position.z).toFixed(3) };
      for (const bad of ['stone_axe', 'axe']) {
        P.setTool(bad); await sleep(320);
        const hp0 = n.health, s0 = P.sum('stone'), ev0 = I.sparkStats.events;
        const { started, sw0 } = await P.swingNow();
        await sleep(1050);
        for (let i = 0; i < 30 && I.swingState.cooldown > 0; i++) await sleep(40);
        out.noops[bad] = { started, sw0, hp0, hp: n.health, stone0: s0, stone: P.sum('stone'), ev0, ev: I.sparkStats.events, alive: n.alive, vm: I.vm };
      }
      P.setTool('pickaxe'); await sleep(320);
      const { started, sw0, t0 } = await P.swingNow();
      let hitAt = null;
      for (let i = 0; i < 120; i++) { await sleep(15); if (n.health < 14) { hitAt = { ...I.swingState, pose: !!I.swingState.pose, elapsed: +((performance.now() - t0) / 1000).toFixed(3) }; break; } }
      for (let i = 0; i < 80 && I.swingState.t >= 0; i++) await sleep(15);
      const gains = [P.sum('stone')]; const hps = [n.health]; const hitNums = [n.hitsTaken];
      for (let h = 0; h < 13; h++) { const b = P.sum('stone'); I.pickaxeHit(); gains.push(P.sum('stone') - b); hps.push(n.health); hitNums.push(n.hitsTaken); }
      await sleep(60);
      out.pickaxe = { started, sw0, hitAt, gains, hps, hitNums, total: P.sum('stone'), health: n.health, alive: n.alive, hitsTaken: n.hitsTaken, collected: { ...n.collected }, inScene: I.scene.children.includes(n.mesh), colliderStill: I.colliders.includes(n.collider), stacks: I.inventory.slots.filter((s) => s && s.id === 'stone').map((s) => s.count), lastTool: I.sparkStats.lastTool, lastTarget: I.sparkStats.lastTarget };
      return out;
    }, { pad: nodePads[0] });

    const stoneStone = await A.evaluate(async ({ pad }) => {
      const P = window.__bgProbe, I = window.__island, sleep = P.sleep;
      const n = window.__nodes.stoneStone;
      P.warpPad(pad); await sleep(260); P.aimAtNode(n); await sleep(300);
      P.setTool('stone_pickaxe'); await sleep(320);
      const { started, sw0, t0 } = await P.swingNow();
      let hitAt = null;
      for (let i = 0; i < 120; i++) { await sleep(15); if (n.health < 14) { hitAt = { ...I.swingState, pose: !!I.swingState.pose, elapsed: +((performance.now() - t0) / 1000).toFixed(3) }; break; } }
      for (let i = 0; i < 80 && I.swingState.t >= 0; i++) await sleep(15);
      const gains = [P.sum('stone')]; const hps = [n.health]; const hitNums = [n.hitsTaken];
      for (let h = 0; h < 13; h++) { const b = P.sum('stone'); I.pickaxeHit(); gains.push(P.sum('stone') - b); hps.push(n.health); hitNums.push(n.hitsTaken); }
      await sleep(60);
      return { started, sw0, hitAt, gains, hps, hitNums, total: P.sum('stone'), health: n.health, alive: n.alive, hitsTaken: n.hitsTaken, collected: { ...n.collected }, inScene: I.scene.children.includes(n.mesh), colliderStill: I.colliders.includes(n.collider) };
    }, { pad: nodePads[1] });

    const stoneRock = await A.evaluate(async ({ pad }) => {
      const P = window.__bgProbe, I = window.__island, sleep = P.sleep;
      const n = window.__nodes.stoneRock;
      P.warpPad(pad); await sleep(260); P.aimAtNode(n); await sleep(300);
      P.setTool('rock'); await sleep(320);
      const { started, sw0, t0 } = await P.swingNow();
      let hitAt = null;
      for (let i = 0; i < 120; i++) { await sleep(15); if (n.health < 14) { hitAt = { ...I.swingState, pose: !!I.swingState.pose, elapsed: +((performance.now() - t0) / 1000).toFixed(3) }; break; } }
      let swingEnd = null;
      for (let i = 0; i < 100; i++) { await sleep(15); if (I.swingState.t < 0) { swingEnd = { ...I.swingState, pose: !!I.swingState.pose, elapsed: +((performance.now() - t0) / 1000).toFixed(3) }; break; } }
      const earlySwing = I.swing();
      const earlyState = { ...I.swingState, pose: !!I.swingState.pose, elapsed: +((performance.now() - t0) / 1000).toFixed(3) };
      let readyAt = null;
      for (let i = 0; i < 180; i++) { await sleep(20); if (I.swingState.cooldown <= 0) { readyAt = +((performance.now() - t0) / 1000).toFixed(3); break; } }
      const atReady = { ...I.swingState, pose: !!I.swingState.pose };
      const gains = [P.sum('stone')]; const hps = [n.health]; const hitNums = [n.hitsTaken];
      for (let h = 0; h < 13; h++) { const b = P.sum('stone'); I.rockHit(); gains.push(P.sum('stone') - b); hps.push(n.health); hitNums.push(n.hitsTaken); }
      await sleep(60);
      return { started, sw0, hitAt, swingEnd, earlySwing, earlyState, readyAt, atReady, gains, hps, hitNums, total: P.sum('stone'), health: n.health, alive: n.alive, hitsTaken: n.hitsTaken, collected: { ...n.collected }, inScene: I.scene.children.includes(n.mesh), colliderStill: I.colliders.includes(n.collider) };
    }, { pad: nodePads[2] });

    check('node eligibility: real swings with stone axe and metal axe at a stone node do nothing (14/14 health, 0 stone, 0 sparks, node alive)',
      ['stone_axe', 'axe'].every((bad) => { const r = stonePick.noops[bad]; return r && r.started === true && r.sw0.tool === bad && r.sw0.pose === true && r.hp === 14 && r.hp0 === 14 && r.stone === 0 && r.stone0 === 0 && r.ev === r.ev0 && r.alive === true; }) &&
      stonePick.aimDist < 3.0,
      { noops: stonePick.noops, aimDist: stonePick.aimDist });

    check('stone node + metal pickaxe (100% baseline): 14 real contacts give the exact 71/72... schedule, total exactly 1000 in one stack, node breaks only on hit 14 and leaves the scene/colliders',
      stonePick.pickaxe.started === true &&
      eqArr(stonePick.pickaxe.gains, sched('pickaxe', 1000, 14)) &&
      eqArr(stonePick.pickaxe.hps, [13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]) &&
      eqArr(stonePick.pickaxe.hitNums, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]) &&
      stonePick.pickaxe.total === 1000 && stonePick.pickaxe.collected.stone === 1000 && stonePick.pickaxe.stacks.length === 1 && stonePick.pickaxe.stacks[0] === 1000 &&
      stonePick.pickaxe.health === 0 && stonePick.pickaxe.alive === false && stonePick.pickaxe.inScene === false && stonePick.pickaxe.colliderStill === false &&
      stonePick.pickaxe.lastTool === 'pickaxe' && stonePick.pickaxe.lastTarget === 'stone',
      { gains: stonePick.pickaxe && stonePick.pickaxe.gains, total: stonePick.pickaxe && stonePick.pickaxe.total, stacks: stonePick.pickaxe && stonePick.pickaxe.stacks });

    check('stone node + stone pickaxe (75% tier): 14 real contacts give the exact floor-share 53/54... schedule, total exactly 750, node breaks on hit 14',
      stoneStone.started === true && eqArr(stoneStone.gains, sched('stone_pickaxe', 1000, 14)) && sum(stoneStone.gains) === 750 &&
      stoneStone.total === 750 && stoneStone.collected.stone === 750 && eqArr(stoneStone.hps, [13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]) &&
      stoneStone.health === 0 && stoneStone.alive === false && stoneStone.inScene === false && stoneStone.colliderStill === false,
      { gains: stoneStone.gains, total: stoneStone.total });

    check('stone node + rock (50% primitive tier): 14 real contacts give the exact floor-share 35/36... schedule, total exactly 500, node breaks on hit 14',
      stoneRock.started === true && eqArr(stoneRock.gains, sched('rock', 1000, 14)) && sum(stoneRock.gains) === 500 &&
      stoneRock.total === 500 && stoneRock.collected.stone === 500 && eqArr(stoneRock.hps, [13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]) &&
      stoneRock.health === 0 && stoneRock.alive === false && stoneRock.inScene === false && stoneRock.colliderStill === false,
      { gains: stoneRock.gains, total: stoneRock.total });

    const rockImpactTotal = stoneRock.hitAt ? stoneRock.hitAt.cooldown + stoneRock.hitAt.t * 0.46 : NaN;
    check('rock node cadence: swing starts at 1.4 s, the node impact restates cooldown so total from swing start is 2.1 s (cooldown + elapsed = 2.1), swing() is refused while cooling and the cooldown clears ~2.1 s after the swing started',
      stoneRock.sw0.cooldown === 1.4 && stoneRock.sw0.tool === 'rock' && stoneRock.sw0.t === 0 && stoneRock.sw0.pose === true &&
      stoneRock.hitAt && stoneRock.hitAt.t >= 0.48 && stoneRock.hitAt.t < 1 && near(rockImpactTotal, 2.1, 0.08) &&
      stoneRock.earlySwing === false && stoneRock.earlyState.cooldown > 0 && stoneRock.earlyState.elapsed < 1.6 &&
      stoneRock.readyAt !== null && stoneRock.readyAt >= 1.9 && stoneRock.readyAt <= 2.45 && stoneRock.atReady.cooldown === 0,
      { sw0: stoneRock.sw0, hitAt: stoneRock.hitAt, rockImpactTotal: +rockImpactTotal.toFixed(4), earlySwing: stoneRock.earlySwing, earlyState: stoneRock.earlyState, readyAt: stoneRock.readyAt });

    async function depleteNodeDirect(key, pad, tool, kind) {
      const items = Object.keys(RULES.RESOURCE_TYPES[kind].rewards);
      return A.evaluate(async ({ key, pad, tool, items }) => {
        const P = window.__bgProbe, I = window.__island, sleep = P.sleep;
        const n = window.__nodes[key];
        P.warpPad(pad); await sleep(260); P.aimAtNode(n); await sleep(300);
        P.setTool(tool); await sleep(320);
        const gains = []; const hps = [];
        for (let h = 0; h < 14; h++) {
          const before = {}; for (const id of items) before[id] = P.sum(id);
          if (tool === 'rock') I.rockHit(); else I.pickaxeHit();
          const g = {}; for (const id of items) g[id] = P.sum(id) - before[id];
          gains.push(g); hps.push(n.health);
        }
        await sleep(60);
        const totals = {}; for (const id of items) totals[id] = P.sum(id);
        return { key, id: n.id, type: n.type, tool, gains, hps, totals, collected: { ...n.collected }, health: n.health, alive: n.alive, hitsTaken: n.hitsTaken, inScene: I.scene.children.includes(n.mesh), colliderStill: I.colliders.includes(n.collider), stacks: Object.fromEntries(items.map((id) => [id, I.inventory.slots.filter((s) => s && s.id === id).map((s) => s.count)])), lastTool: I.sparkStats.lastTool, lastTarget: I.sparkStats.lastTarget };
      }, { key, pad, tool, items });
    }
    const metalPick = await depleteNodeDirect('metalPick', nodePads[3], 'pickaxe', 'metal');
    const metalStone = await depleteNodeDirect('metalStone', nodePads[4], 'stone_pickaxe', 'metal');
    const metalRock = await depleteNodeDirect('metalRock', nodePads[5], 'rock', 'metal');
    const sulfurPick = await depleteNodeDirect('sulfurPick', nodePads[6], 'pickaxe', 'sulfur');
    const sulfurStone = await depleteNodeDirect('sulfurStone', nodePads[7], 'stone_pickaxe', 'sulfur');
    const sulfurRock = await depleteNodeDirect('sulfurRock', nodePads[8], 'rock', 'sulfur');

    function metalCheck(r, tool, oreTotal, hqTotal) {
      return r && eqArr(r.gains.map((g) => g.metal_ore), sched(tool, 600, 14)) &&
        eqArr(r.gains.map((g) => g.high_quality_metal_ore), sched(tool, 2, 14)) &&
        sum(r.gains.map((g) => g.metal_ore)) === oreTotal && sum(r.gains.map((g) => g.high_quality_metal_ore)) === hqTotal &&
        r.totals.metal_ore === oreTotal && r.totals.high_quality_metal_ore === hqTotal &&
        r.collected.metal_ore === oreTotal && r.collected.high_quality_metal_ore === hqTotal &&
        r.health === 0 && r.alive === false && r.inScene === false && r.colliderStill === false &&
        eqArr(r.hps, [13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
    }
    check('metal node: metal pickaxe = 600 ore + 2 HQM (HQM on hits 7 and 14), stone pickaxe = 450 ore + 1 HQM, rock = 300 ore + 1 HQM; every per-hit array matches rules.toolYieldForHit and all break on hit 14',
      metalCheck(metalPick, 'pickaxe', 600, 2) && metalCheck(metalStone, 'stone_pickaxe', 450, 1) && metalCheck(metalRock, 'rock', 300, 1) &&
      eqArr(metalPick.gains.map((g) => g.high_quality_metal_ore), sched('pickaxe', 2, 14)) &&
      metalPick.gains[6].high_quality_metal_ore === 1 && metalPick.gains[13].high_quality_metal_ore === 1 &&
      metalStone.gains[13].high_quality_metal_ore === 1 && metalRock.gains[13].high_quality_metal_ore === 1,
      { pick: { totals: metalPick.totals, hq: metalPick.gains.map((g) => g.high_quality_metal_ore) }, stone: { totals: metalStone.totals, hq: metalStone.gains.map((g) => g.high_quality_metal_ore) }, rock: { totals: metalRock.totals, hq: metalRock.gains.map((g) => g.high_quality_metal_ore) } });

    function sulfurCheck(r, tool, total) {
      return r && eqArr(r.gains.map((g) => g.sulfur_ore), sched(tool, 300, 14)) && sum(r.gains.map((g) => g.sulfur_ore)) === total &&
        r.totals.sulfur_ore === total && r.collected.sulfur_ore === total && r.health === 0 && r.alive === false &&
        r.inScene === false && r.colliderStill === false && eqArr(r.hps, [13, 12, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0]);
    }
    check('sulfur node: metal pickaxe = 300, stone pickaxe = 225, rock = 150 sulfur ore; exact per-hit floor-share arrays, every node breaks on hit 14 and leaves the scene/colliders',
      sulfurCheck(sulfurPick, 'pickaxe', 300) && sulfurCheck(sulfurStone, 'stone_pickaxe', 225) && sulfurCheck(sulfurRock, 'rock', 150),
      { pick: sulfurPick.gains.map((g) => g.sulfur_ore), stone: sulfurStone.gains.map((g) => g.sulfur_ore), rock: sulfurRock.gains.map((g) => g.sulfur_ore) });

    // ---------------------------------------------------------------------
    // 4. Trees: eligibility no-ops, real cooldown reads, held-LMB cadence,
    //    full 1000 / 750 / 500 depletions
    // ---------------------------------------------------------------------
    const mixed = await A.evaluate(async () => {
      const P = window.__bgProbe, I = window.__island, sleep = P.sleep;
      const t = window.__trees.mixed;
      I.warp(t.base.x, t.base.z + 2.7); await sleep(280);
      const e = I.camera.position; const dx = t.base.x - e.x, dz = t.base.z - e.z, dy = (t.base.y + 1.5) - e.y;
      I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); await sleep(320);
      const out = { health0: t.health, noops: {}, hits: {} };
      for (const bad of ['pickaxe', 'stone_pickaxe']) {
        P.setTool(bad); await sleep(320);
        const hp0 = t.health, w0 = P.sum('wood'), ev0 = I.sparkStats.events;
        const { started, sw0 } = await P.swingNow();
        await sleep(950);
        for (let i = 0; i < 40 && I.swingState.cooldown > 0; i++) await sleep(40);
        out.noops[bad] = { started, sw0, hp0, hp: t.health, w0, wood: P.sum('wood'), ev0, ev: I.sparkStats.events, state: t.state };
      }
      for (const tool of ['rock', 'axe', 'stone_axe']) {
        P.setTool(tool); await sleep(320);
        const hp0 = t.health, w0 = P.sum('wood'), ev0 = I.sparkStats.events;
        const { started, sw0 } = await P.swingNow();
        let hitAt = null;
        for (let i = 0; i < 120; i++) { await sleep(15); if (t.health < hp0) { hitAt = { ...I.swingState, pose: !!I.swingState.pose }; break; } }
        const evHit = I.sparkStats.events - ev0; const lastTool = I.sparkStats.lastTool, lastTarget = I.sparkStats.lastTarget;
        const gain = P.sum('wood') - w0;
        for (let i = 0; i < 80 && I.swingState.t >= 0; i++) await sleep(15);
        for (let i = 0; i < 60 && I.swingState.cooldown > 0; i++) await sleep(40);
        out.hits[tool] = { started, sw0, hp0, hp: t.health, gain, events: evHit, lastTool, lastTarget, hitAt };
      }
      out.health = t.health; out.state = t.state; out.wood = P.sum('wood');
      return out;
    });
    check('tree eligibility: real swings with metal pickaxe and stone pickaxe at a pine tree do nothing (20/20 health, 0 wood, 0 sparks); rock/axe/stone axe each land (first-hit 25/50/37 wood, sparks on every contact) and their swingState.cooldown starts at 1.4 / 1.0 / 0.8 s',
      ['pickaxe', 'stone_pickaxe'].every((bad) => { const r = mixed.noops[bad]; return r && r.started === true && r.sw0.tool === bad && r.sw0.pose === true && r.hp === 20 && r.hp0 === 20 && r.wood === 0 && r.w0 === 0 && r.ev === r.ev0 && r.state === 'alive'; }) &&
      mixed.hits.rock.gain === 25 && mixed.hits.rock.events === 1 && mixed.hits.rock.lastTool === 'rock' && mixed.hits.rock.lastTarget === 'tree' && mixed.hits.rock.sw0.cooldown === 1.4 &&
      mixed.hits.axe.gain === 50 && mixed.hits.axe.events === 1 && mixed.hits.axe.lastTool === 'axe' && mixed.hits.axe.lastTarget === 'tree' && mixed.hits.axe.sw0.cooldown === 1.0 &&
      mixed.hits.stone_axe.gain === 37 && mixed.hits.stone_axe.events === 1 && mixed.hits.stone_axe.lastTool === 'stone_axe' && mixed.hits.stone_axe.lastTarget === 'tree' && mixed.hits.stone_axe.sw0.cooldown === 0.8 &&
      mixed.health === 17 && mixed.state === 'alive',
      { noops: mixed.noops, hits: mixed.hits, health: mixed.health });

    async function holdTree(key, tool, holdMs) {
      await A.evaluate(async ({ key, tool }) => {
        const P = window.__bgProbe, I = window.__island, sleep = P.sleep;
        const t = window.__trees[key]; window.__holdTree = t;
        I.warp(t.base.x, t.base.z + 2.7); await sleep(280);
        const e = I.camera.position; const dx = t.base.x - e.x, dz = t.base.z - e.z, dy = (t.base.y + 1.5) - e.y;
        I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); await sleep(320);
        P.setTool(tool); await sleep(340);
        for (let i = 0; i < 120 && (I.swingState.cooldown > 0 || I.swingState.t >= 0); i++) await sleep(30);
        const samples = []; window.__holdSamples = samples; const t0 = performance.now();
        window.__holdTimer = setInterval(() => { samples.push({ t: Math.round(performance.now() - t0), hp: window.__holdTree.health, wood: window.__bgProbe.sum('wood') }); }, 12);
      }, { key, tool });
      await A.mouse.down({ button: 'left' });
      await sleep(holdMs);
      await A.mouse.up({ button: 'left' });
      await sleep(380);
      return A.evaluate(async ({ tool }) => {
        const P = window.__bgProbe, I = window.__island, sleep = P.sleep;
        const t = window.__holdTree; clearInterval(window.__holdTimer);
        const samples = window.__holdSamples || [];
        const changes = []; let lastHp = 20;
        for (const s of samples) { if (s.hp !== lastHp) { changes.push({ t: s.t, hp: s.hp, wood: s.wood }); lastHp = s.hp; } }
        for (let i = 0; i < 80 && I.swingState.t >= 0; i++) await sleep(15);
        await sleep(60);
        const afterHold = { health: t.health, wood: P.sum('wood'), primaryHeld: I.swingState.primaryHeld, swinging: I.swingState.t >= 0 };
        const finishGains = []; const finishHps = []; let guard = 0;
        while (t.health > 0 && guard++ < 25) {
          const b = P.sum('wood');
          if (tool === 'rock') I.rockHit(); else I.chopHit();
          finishGains.push(P.sum('wood') - b); finishHps.push(t.health);
        }
        await sleep(100);
        const holdGains = changes.map((c, i) => c.wood - (i ? changes[i - 1].wood : 0));
        return { changes, holdGains, afterHold, finishGains, finishHps, health: t.health, state: t.state, total: P.sum('wood'), decals: t.decals ? t.decals.length : null };
      }, { tool });
    }

    const axeHold = await holdTree('axe', 'axe', 3500);
    const stoneAxeHold = await holdTree('stoneAxe', 'stone_axe', 2900);
    const axeGains = axeHold.holdGains.concat(axeHold.finishGains);
    const axeGaps = axeHold.changes.slice(1).map((c, i) => c.t - axeHold.changes[i].t);
    const stoneGainsAll = stoneAxeHold.holdGains.concat(stoneAxeHold.finishGains);
    const stoneGaps = stoneAxeHold.changes.slice(1).map((c, i) => c.t - stoneAxeHold.changes[i].t);
    check('tree + metal axe with real held LMB: auto-repeats at ~1.0 s without re-clicking (hit gaps measured), every held hit gives 50 wood, then direct contacts finish exactly 20 hits / 1000 wood on the shared schedule and the tree falls',
      axeHold.changes.length >= 3 && axeGaps.every((g) => g >= 830 && g <= 1190) &&
      axeHold.holdGains.every((g) => g === 50) && axeHold.afterHold.primaryHeld === false && axeHold.afterHold.swinging === false &&
      eqArr(axeGains, sched('axe', 1000, 20)) && axeGains.length === 20 && sum(axeGains) === 1000 && axeHold.total === 1000 &&
      axeHold.health === 0 && axeHold.state === 'falling' && axeHold.decals === 20,
      { holdHits: axeHold.changes.length, gaps: axeGaps, holdGains: axeHold.holdGains, afterHold: axeHold.afterHold, total: axeHold.total, state: axeHold.state, all: axeGains });
    check('tree + stone axe with real held LMB: auto-repeats at ~0.8 s, held/finish contacts follow the exact 75% 37/38... schedule for exactly 20 hits / 750 wood and the tree falls',
      stoneAxeHold.changes.length >= 3 && stoneGaps.every((g) => g >= 650 && g <= 980) &&
      stoneAxeHold.holdGains.every((g) => g === 37 || g === 38) &&
      eqArr(stoneGainsAll, sched('stone_axe', 1000, 20)) && stoneGainsAll.length === 20 && sum(stoneGainsAll) === 750 && stoneAxeHold.total === 750 &&
      stoneAxeHold.health === 0 && stoneAxeHold.state === 'falling' && stoneAxeHold.decals === 20,
      { holdHits: stoneAxeHold.changes.length, gaps: stoneGaps, holdGains: stoneAxeHold.holdGains, total: stoneAxeHold.total, state: stoneAxeHold.state });

    const treeRock = await A.evaluate(async () => {
      const P = window.__bgProbe, I = window.__island, sleep = P.sleep;
      const t = window.__trees.rock;
      I.warp(t.base.x, t.base.z + 2.7); await sleep(280);
      const e = I.camera.position; const dx = t.base.x - e.x, dz = t.base.z - e.z, dy = (t.base.y + 1.5) - e.y;
      I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); await sleep(320);
      P.setTool('rock'); await sleep(320);
      const { started, sw0 } = await P.swingNow();
      let hitAt = null;
      for (let i = 0; i < 120; i++) { await sleep(15); if (t.health < 20) { hitAt = { ...I.swingState, pose: !!I.swingState.pose }; break; } }
      for (let i = 0; i < 80 && I.swingState.t >= 0; i++) await sleep(15);
      const gains = [P.sum('wood')]; const hps = [t.health];
      for (let h = 0; h < 19; h++) { const b = P.sum('wood'); I.rockHit(); gains.push(P.sum('wood') - b); hps.push(t.health); }
      await sleep(100);
      return { started, sw0, hitAt, gains, hps, total: P.sum('wood'), health: t.health, state: t.state, decals: t.decals ? t.decals.length : null };
    });
    check('tree + rock: first swing starts at 1.4 s, every one of the 20 hits pays exactly 25 wood (500 total, 50% of the axe baseline), and the tree falls on hit 20',
      treeRock.started === true && treeRock.sw0.tool === 'rock' && treeRock.sw0.cooldown === 1.4 && treeRock.sw0.pose === true &&
      treeRock.hitAt && treeRock.hitAt.t >= 0.48 &&
      eqArr(treeRock.gains, sched('rock', 1000, 20)) && treeRock.gains.every((g) => g === 25) && sum(treeRock.gains) === 500 &&
      treeRock.total === 500 && treeRock.health === 0 && treeRock.state === 'falling' && treeRock.decals === 20,
      { sw0: treeRock.sw0, hitAt: treeRock.hitAt, gains: treeRock.gains, total: treeRock.total, state: treeRock.state });

    check('cooldown-at-swing-start values for every harvest tool: axe 1.0 s, pickaxe 1.5 s, stone axe 0.8 s, stone pickaxe 1.2 s, rock 1.4 s on a tree, and rock 1.4 s at the start of a node swing (before the 2.1 s restatement)',
      stonePick.pickaxe.sw0.cooldown === 1.5 && stonePick.pickaxe.sw0.tool === 'pickaxe' && stonePick.pickaxe.sw0.pose === true &&
      stoneStone.sw0.cooldown === 1.2 && stoneStone.sw0.tool === 'stone_pickaxe' && stoneStone.sw0.pose === true &&
      stoneRock.sw0.cooldown === 1.4 && stoneRock.sw0.tool === 'rock' && stoneRock.sw0.pose === true &&
      mixed.hits.axe.sw0.cooldown === 1.0 && mixed.hits.stone_axe.sw0.cooldown === 0.8 && mixed.hits.rock.sw0.cooldown === 1.4 &&
      near(stonePick.pickaxe.hitAt.cooldown + stonePick.pickaxe.hitAt.t * 0.56, 1.5, 0.08) &&
      near(stoneStone.hitAt.cooldown + stoneStone.hitAt.t * 0.46, 1.2, 0.08),
      { axe: mixed.hits.axe.sw0, pickaxe: stonePick.pickaxe.sw0, stoneAxe: mixed.hits.stone_axe.sw0, stonePick: stoneStone.sw0, rockTree: mixed.hits.rock.sw0, rockNode: stoneRock.sw0, pickHitAt: stonePick.pickaxe.hitAt, stoneHitAt: stoneStone.hitAt });

    // ---------------------------------------------------------------------
    // 5. Fallen logs: rock / stone axe / axe with exact integer schedules
    // ---------------------------------------------------------------------
    const usedLogs = [];
    async function runLogTest(tool) {
      const r = await A.evaluate(async ({ tool, used, spawn }) => {
        const P = window.__bgProbe, I = window.__island, sleep = P.sleep;
        const hitFn = tool === 'rock' ? () => I.rockHit() : () => I.chopHit();
        const cands = I.colliders.filter((c) => c.tag === 'log' && c.alive && c.health === 10 && !used.includes(c.idx))
          .map((c) => ({ c, d: Math.hypot(c.x - spawn.x, c.z - spawn.z) })).sort((a, b) => a.d - b.d).slice(0, 10);
        const attempts = [];
        for (const { c } of cands) {
          const rad = Math.max(c.r0, c.r1), nx = -c.hz, nz = c.hx;
          for (const side of [1, -1]) {
            for (const off of [rad + 1.6, rad + 2.2, rad + 1.2, rad + 2.8]) {
              const px = c.x + nx * side * off, pz = c.z + nz * side * off;
              if (!(I.sampleTerrain(px, pz) > 1)) continue;
              P.setTool(tool); await sleep(240);
              I.warp(px, pz); await sleep(70);
              const e = I.camera.position; const dx = c.x - e.x, dy = c.seat - e.y, dz = c.z - e.z;
              I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); await sleep(230);
              const hp0 = c.health, ev0 = I.sparkStats.events;
              const res = hitFn();
              if (res !== 'log' || c.health !== hp0 - 1) { attempts.push({ idx: c.idx, side, off: +off.toFixed(2), res, hp: c.health }); continue; }
              const gains = [P.sum('wood')]; const hps = [c.health];
              let guard = 0;
              while (c.alive && guard++ < 14) { const w = P.sum('wood'); hitFn(); gains.push(P.sum('wood') - w); hps.push(c.health); }
              const lastTool = I.sparkStats.lastTool, lastTarget = I.sparkStats.lastTarget, ev = I.sparkStats.events - ev0;
              await sleep(1000);
              return { ok: true, idx: c.idx, x: +c.x.toFixed(1), z: +c.z.toFixed(1), hp0, gains, hps, health: c.health, alive: c.alive, gone: !!c.gone, total: P.sum('wood'), ev, lastTool, lastTarget, attempts };
            }
          }
        }
        return { ok: false, attempts };
      }, { tool, used: usedLogs.slice(), spawn: spawnPos });
      if (r.ok) usedLogs.push(r.idx);
      return r;
    }
    const logRock = await runLogTest('rock');
    const logStone = await runLogTest('stone_axe');
    const logAxe = await runLogTest('axe');

    check('fallen log + rock: 10 hits yield exactly the 50% integer schedule [0,1,0,1,0,1,0,1,0,1] = 5 wood (no rounded-up half log); the log collapses and is removed after its last hit',
      logRock.ok === true && logRock.hp0 === 10 && eqArr(logRock.gains, sched('rock', 10, 10)) && logRock.gains.join('') === '0101010101' &&
      sum(logRock.gains) === 5 && logRock.total === 5 && eqArr(logRock.hps, [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]) &&
      logRock.alive === false && logRock.gone === true && logRock.ev === 10 && logRock.lastTarget === 'log' && logRock.lastTool === 'rock',
      { log: logRock });
    check('fallen log + stone axe: 10 hits yield exactly the 75% integer schedule [0,1,1,0,1,1,0,1,1,1] = 7 wood; axe yields 1 per hit = 10 wood; both logs collapse and vanish',
      logStone.ok === true && logStone.hp0 === 10 && eqArr(logStone.gains, sched('stone_axe', 10, 10)) && logStone.gains.join('') === '0110110111' &&
      sum(logStone.gains) === 7 && logStone.total === 7 && logStone.alive === false && logStone.gone === true && logStone.ev === 10 && logStone.lastTool === 'stone_axe' && logStone.lastTarget === 'log' &&
      logAxe.ok === true && logAxe.hp0 === 10 && eqArr(logAxe.gains, sched('axe', 10, 10)) && logAxe.gains.every((g) => g === 1) &&
      logAxe.total === 10 && logAxe.alive === false && logAxe.gone === true && logAxe.ev === 10 && logAxe.lastTool === 'axe' && logAxe.lastTarget === 'log',
      { stone: logStone, axe: logAxe });

    // ---------------------------------------------------------------------
    // 6. Screenshots: first-person rock / stone axe / stone pickaxe / torch
    //    at rest composed into one contact sheet (2x2).
    // ---------------------------------------------------------------------
    let shotResults = {};
    if (SHOT) {
      await A.evaluate((sp) => { const I = window.__island; I.setDayTime(0.30); I.warp(sp.x, sp.z); I.setYaw(-1.5708); I.setPitch(0.02); I.player.vel.set(0, 0, 0); I.tick(0.001); }, spawnPos);
      await A.waitForFunction(() => window.__island.viewmodelLighting.nightAmount === 0, { timeout: 4000 }).catch(() => {});
      await sleep(450);
      await A.evaluate(() => { const el = document.getElementById('chat-log'); window.__chatLogPrev = el ? el.style.display : null; if (el) el.style.display = 'none'; });
      const tiles = {};
      for (const tool of ['rock', 'stone_axe', 'stone_pickaxe', 'torch']) {
        await A.evaluate((t) => window.__bgProbe.setTool(t), tool);
        await sleep(950);
        tiles[tool] = await A.screenshot({ encoding: 'base64', type: 'png' });
      }
      await A.evaluate(() => { const el = document.getElementById('chat-log'); if (el) el.style.display = window.__chatLogPrev || ''; });
      const labels = {
        rock: ['ROCK', 'starter tool - 50% yield - 1.4 s tree/log - 2.1 s node'],
        stone_axe: ['STONE AXE', '75% yield - 0.8 s - trees & logs only'],
        stone_pickaxe: ['STONE PICKAXE', '75% yield - 1.2 s - resource nodes only'],
        torch: ['TORCH', 'held at rest - starts unlit - RMB toggles light'],
      };
      const tileHtml = (tool) => '<div class="tile"><img src="data:image/png;base64,' + tiles[tool] + '"><div class="cap"><b>' + labels[tool][0] + '</b><span>' + labels[tool][1] + '</span></div></div>';
      const html = '<!doctype html><html><head><meta charset="utf-8"><style>' +
        'html,body{margin:0;width:1920px;height:1080px;background:#080b0e;overflow:hidden;font-family:"Segoe UI",Arial,sans-serif}' +
        '.grid{display:grid;grid-template-columns:960px 960px;grid-template-rows:540px 540px;width:1920px;height:1080px}' +
        '.tile{position:relative;width:960px;height:540px;overflow:hidden;box-shadow:inset 0 0 0 1px #0a0d10}' +
        '.tile img{display:block;width:960px;height:540px;object-fit:cover}' +
        '.cap{position:absolute;left:0;right:0;bottom:0;padding:16px 26px 15px;background:linear-gradient(180deg,rgba(4,6,8,0),rgba(4,6,8,.86) 55%);color:#eef2f4;display:flex;align-items:baseline;gap:14px}' +
        '.cap b{font-size:26px;letter-spacing:1.2px;font-weight:800;color:#ffd98a}' +
        '.cap span{font-size:17px;color:#cdd8de;letter-spacing:.2px}' +
        '</style></head><body><div class="grid">' + tileHtml('rock') + tileHtml('stone_axe') + tileHtml('stone_pickaxe') + tileHtml('torch') + '</div></body></html>';
      const sheet = await browser.newPage();
      await sheet.setViewport({ width: 1920, height: 1080 });
      await sheet.setContent(html, { waitUntil: 'load' });
      await sheet.waitForFunction(() => Array.from(document.images).every((i) => i.complete && i.naturalWidth > 0), { timeout: 10000 });
      await sleep(200);
      await sheet.screenshot({ path: path.join(__dirname, 'base_game_tools_viewmodels.png') });
      await sheet.close();
      shotResults.viewmodels = 'base_game_tools_viewmodels.png';
    }

    // ---------------------------------------------------------------------
    // 7. Torch: equip state, real right-click toggles, pool invariants,
    //    switch-away, left-click, bow/hammer/build wheel non-interference
    // ---------------------------------------------------------------------
    await A.evaluate((sp) => { const I = window.__island; I.setDayTime(0.30); I.warp(sp.x, sp.z); I.setYaw(-1.5708); I.setPitch(0.02); I.player.vel.set(0, 0, 0); I.tick(0.001); __bgProbe.setInv([['rock', 1], ['torch', 1]]); }, spawnPos);
    await sleep(500);

    const torchEquip = await A.evaluate(async () => {
      const I = window.__island, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      I.inventory.selectHotbar(1); await sleep(420);
      const T = I.torch, lm = T.localMesh;
      let pointLights = 0; I.scene.traverse((o) => { if (o.isPointLight) pointLights++; });
      return {
        vm: I.vm, selected: I.inventory.selected, lit: T.lit, published: T.published, localIntensity: T.localIntensity, litLights: T.litLights,
        flameVisible: lm && lm.userData.torch && lm.userData.torch.flame ? lm.userData.torch.flame.visible : null,
        hasTorchUD: !!(lm && lm.userData && lm.userData.torch && lm.userData.torch.flame && lm.userData.torch.ember),
        localMeshVisible: !!(lm && lm.visible), poolUuids: T.pool.map((l) => l.uuid), poolIntensities: T.pool.map((l) => l.intensity),
        poolLen: T.pool.length, poolSize: T.poolSize, pointLights, radius: T.radius,
      };
    });
    check('torch equip: selecting hotbar slot 1 builds the held torch viewmodel and it ALWAYS starts off (lit false, published false, flame hidden, local intensity 0, 8-light pool dark)',
      torchEquip.vm === 'torch' && torchEquip.selected === 1 && torchEquip.lit === false && torchEquip.published === false &&
      torchEquip.localIntensity === 0 && torchEquip.litLights === 0 && torchEquip.flameVisible === false && torchEquip.hasTorchUD === true &&
      torchEquip.localMeshVisible === true && torchEquip.poolLen === 8 && torchEquip.poolSize === 8 && torchEquip.radius === 12 &&
      torchEquip.poolIntensities.every((v) => v === 0),
      torchEquip);

    const baselinePool = torchEquip.poolUuids.slice();
    const baselinePointLights = torchEquip.pointLights;
    const toggleStates = [];
    for (let k = 0; k < 4; k++) {
      await A.mouse.click(640, 360, { button: 'right' });
      await sleep(300);
      toggleStates.push(await A.evaluate(() => {
        const I = window.__island, T = I.torch, lm = T.localMesh, pl = T.pool[0];
        let pointLights = 0; I.scene.traverse((o) => { if (o.isPointLight) pointLights++; });
        return {
          lit: T.lit, published: T.published,
          flameVisible: lm && lm.userData.torch && lm.userData.torch.flame ? lm.userData.torch.flame.visible : null,
          localIntensity: T.localIntensity, litLights: T.litLights,
          pool: T.pool.map((l) => +l.intensity.toFixed(4)), owner0: pl.userData.torchOwner || null, poolPos: pl.position.toArray(), cam: I.camera.position.toArray(),
          player: I.player.pos.toArray(), poolDist: pl.distance, poolOwnerDist: +Math.hypot(pl.position.x - I.player.pos.x, pl.position.y - (I.player.pos.y + 1.7), pl.position.z - I.player.pos.z).toFixed(3),
          poolLen: T.pool.length, uuids: T.pool.map((l) => l.uuid), pointLights,
          bow: { drawing: I.bow.drawing, rmbHeld: I.bow.rmbHeld, chambered: I.bow.chambered, shots: I.bow.shots },
          upgradeOpen: I.upgrade.open, buildRadialOpen: I.build.radialOpen, buildMode: I.build.mode, swingT: I.swingState.t,
        };
      }));
    }
    const onStates = [toggleStates[0], toggleStates[2]];
    const offStates = [toggleStates[1], toggleStates[3]];
    check('real right-click on the canvas toggles the held torch on/off/on/off (4 toggles): lit + published + flame visibility alternate, litLights 1/0, pool[0] intensity ~2.85 only while lit',
      toggleStates.map((s) => s.lit).join(',') === 'true,false,true,false' &&
      toggleStates.map((s) => s.published).join(',') === 'true,false,true,false' &&
      toggleStates.map((s) => s.flameVisible).join(',') === 'true,false,true,false' &&
      toggleStates.map((s) => s.litLights).join(',') === '1,0,1,0' &&
      onStates.every((s) => s.localIntensity >= 2.3 && s.localIntensity <= 3.05 && s.owner0 === 'local' && s.pool[0] > 2.3 && s.poolDist === 12 && s.poolOwnerDist < 2.6) &&
      offStates.every((s) => s.localIntensity === 0 && s.pool.every((v) => v === 0) && s.owner0 === null),
      { seq: toggleStates.map((s) => ({ lit: s.lit, pub: s.published, flame: s.flameVisible, litLights: s.litLights, local: s.localIntensity, pool0: s.pool[0], dist: s.poolOwnerDist })) });

    check('torch light pool invariants: 8 pool PointLights at distance 12 remain the exact same objects/length before and after every toggle; the scene PointLight count never changes (no lights added or removed); lighting the torch only moves/intensifies pool[0] near the local player',
      baselinePool.length === 8 && toggleStates.every((s) => s.poolLen === 8 && same(s.uuids, baselinePool) && s.pointLights === baselinePointLights && s.poolDist === 12) &&
      onStates.every((s) => s.pool.filter((v) => v > 0).length === 1 && Math.hypot(s.poolPos[0] - s.cam[0], s.poolPos[1] - s.cam[1], s.poolPos[2] - s.cam[2]) < 2.6) &&
      baselinePointLights >= 8,
      { baselinePointLights, after: toggleStates.map((s) => ({ len: s.poolLen, pl: s.pointLights, same: same(s.uuids, baselinePool) })), onPool: onStates.map((s) => s.pool) });

    check('torch right-click conflicts with nothing: while toggling the torch, bow.drawing/rmbHeld stay false (no draw, 0 shots/chambered), upgrade wheel and build wheel stay closed, mode is not build and no swing starts',
      toggleStates.every((s) => s.bow.drawing === false && s.bow.rmbHeld === false && s.bow.chambered === 0 && s.bow.shots === 0 && s.upgradeOpen === false && s.buildRadialOpen === false && s.buildMode !== 'build' && s.swingT === -1),
      toggleStates.map((s) => ({ bow: s.bow, upgrade: s.upgradeOpen, radial: s.buildRadialOpen, mode: s.buildMode, swingT: s.swingT })));

    // Direct toggle() return-value sequence (4 more flips, ends off) and no fuel/burnout.
    const toggleApi = [];
    for (let k = 0; k < 4; k++) {
      toggleApi.push(await A.evaluate(async () => {
        const I = window.__island, T = I.torch;
        const ret = T.toggle();
        await new Promise((r) => setTimeout(r, 270));
        return { ret, lit: T.lit, published: T.published, localIntensity: T.localIntensity, litLights: T.litLights, flameVisible: T.localMesh && T.localMesh.userData.torch.flame.visible, pool: T.pool.map((l) => +l.intensity.toFixed(3)) };
      }));
    }
    const torchShape = await A.evaluate(() => ({ keys: Object.keys(window.__island.torch), itemKeys: Object.keys(window.__island.items.torch), local: window.__island.torch.intensities.local, remote: window.__island.torch.intensities.remote }));
    check('torch toggle() API: 4 direct calls return strict booleans true,false,true,false and match lit; after 8 total toggles the light still burns at its nominal 2.85 intensity (no fuel, no burnout, no fuel fields on the torch item/API)',
      toggleApi.map((t) => t.ret).join(',') === 'true,false,true,false' &&
      toggleApi.every((t, i) => typeof t.ret === 'boolean' && t.lit === t.ret && t.published === t.ret && t.litLights === (t.ret ? 1 : 0) && t.flameVisible === t.ret) &&
      toggleApi[0].localIntensity >= 2.3 && toggleApi[0].localIntensity <= 3.05 && toggleApi[2].localIntensity >= 2.3 &&
      torchShape.local === 2.85 && torchShape.remote === 2.55 && !torchShape.keys.some((k) => /fuel|burn/i.test(k)) && !torchShape.itemKeys.some((k) => /fuel|burn/i.test(k)),
      { toggleApi, torchShape });

    // Switching away while lit extinguishes + publishes false; switching back starts off.
    await A.evaluate(() => window.__island.torch.toggle());
    await sleep(300);
    const litBeforeSwitch = await A.evaluate(() => ({ lit: window.__island.torch.lit, pub: window.__island.torch.published }));
    await A.evaluate(() => window.__island.inventory.selectHotbar(0));
    await sleep(420);
    const awayState = await A.evaluate(() => { const I = window.__island, T = I.torch; return { vm: I.vm, lit: T.lit, published: T.published, localIntensity: T.localIntensity, litLights: T.litLights, pool: T.pool.map((l) => l.intensity), localMesh: T.localMesh }; });
    await A.evaluate(() => window.__island.inventory.selectHotbar(1));
    await sleep(420);
    const backState = await A.evaluate(() => { const I = window.__island, T = I.torch, lm = T.localMesh; return { vm: I.vm, lit: T.lit, published: T.published, localIntensity: T.localIntensity, litLights: T.litLights, flameVisible: lm && lm.userData.torch.flame.visible, pool: T.pool.map((l) => l.intensity) }; });
    check('switching away from a lit torch turns it off and publishes false (pool dark, mesh ung; equip stays rock); selecting the torch again always starts unlit with a freshly built hidden flame',
      litBeforeSwitch.lit === true && litBeforeSwitch.pub === true &&
      awayState.vm === 'rock' && awayState.lit === false && awayState.published === false && awayState.localIntensity === 0 && awayState.litLights === 0 && awayState.pool.every((v) => v === 0) && awayState.localMesh === null &&
      backState.vm === 'torch' && backState.lit === false && backState.published === false && backState.localIntensity === 0 && backState.litLights === 0 && backState.flameVisible === false && backState.pool.every((v) => v === 0),
      { litBeforeSwitch, awayState, backState });

    // Left click while holding a lit torch: no swing, no harm, torch stays lit.
    await A.mouse.click(640, 360, { button: 'right' });
    await sleep(320);
    const preLeft = await A.evaluate(() => ({ lit: window.__island.torch.lit, litLights: window.__island.torch.litLights }));
    await A.mouse.click(640, 360);
    await sleep(350);
    const afterLeft = await A.evaluate(() => {
      const I = window.__island, T = I.torch, lm = T.localMesh;
      return { lit: T.lit, litLights: T.litLights, flameVisible: lm && lm.userData.torch.flame.visible, swingT: I.swingState.t, primaryHeld: I.swingState.primaryHeld, tool: I.swingState.tool, selected: I.inventory.selected, vm: I.vm,
        bow: { drawing: I.bow.drawing, rmbHeld: I.bow.rmbHeld, chambered: I.bow.chambered, shots: I.bow.shots }, upgradeOpen: I.upgrade.open, buildRadialOpen: I.build.radialOpen, buildMode: I.build.mode };
    });
    await A.mouse.click(640, 360, { button: 'right' });
    await sleep(300);
    const offAfterLeft = await A.evaluate(() => ({ lit: window.__island.torch.lit, litLights: window.__island.torch.litLights, pool: window.__island.torch.pool.map((l) => l.intensity) }));
    check('real left-click while holding the lit torch is harmless: no swing starts/continues (swingState.t stays -1, primaryHeld false), torch remains lit, and no bow/hammer/build interaction fires',
      preLeft.lit === true && preLeft.litLights === 1 && afterLeft.lit === true && afterLeft.litLights === 1 && afterLeft.flameVisible === true &&
      afterLeft.swingT === -1 && afterLeft.primaryHeld === false && afterLeft.tool === null && afterLeft.vm === 'torch' && afterLeft.selected === 1 &&
      afterLeft.bow.drawing === false && afterLeft.bow.rmbHeld === false && afterLeft.bow.chambered === 0 && afterLeft.bow.shots === 0 &&
      afterLeft.upgradeOpen === false && afterLeft.buildRadialOpen === false && afterLeft.buildMode !== 'build' &&
      offAfterLeft.lit === false && offAfterLeft.litLights === 0 && offAfterLeft.pool.every((v) => v === 0),
      { preLeft, afterLeft, offAfterLeft });

    // ---------------------------------------------------------------------
    // 8. Night: torch flame is exempt from the viewmodel night tint while the
    //    rest of the torch is darkened; lit night screenshot.
    // ---------------------------------------------------------------------
    // Night scene: stand in front of the surviving mixed tree so the warm light
    // visibly falls on ground + bark.
    await A.evaluate(async () => {
      const I = window.__island, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      const t = window.__trees.mixed;
      // Step off to one side and a little further back so the warm pool lights
      // the ground and the lower bark rather than blowing out the whole trunk.
      I.warp(t.base.x + 2.0, t.base.z + 4.4); await sleep(300);
      const e = I.camera.position; const dx = t.base.x - e.x, dz = t.base.z - e.z, dy = (t.base.y + 2.4) - e.y;
      I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); await sleep(380);
    });
    await A.mouse.click(640, 360, { button: 'right' });
    await sleep(320);
    const dayFlame = await A.evaluate(() => {
      const I = window.__island, lm = I.torch.localMesh, f = lm.userData.torch.flame, core = f.getObjectByName('torch-flame-core');
      return { night: I.viewmodelLighting.nightAmount, lit: I.torch.lit, flame: '#' + f.material.color.getHexString(), core: '#' + core.material.color.getHexString(), flameNoTint: f.userData.noNightTint === true, coreNoTint: core.userData.noNightTint === true, flameMatNoTint: f.material.userData.noNightTint === true, emberNoTint: lm.userData.torch.ember.userData.noNightTint === true };
    });
    await A.evaluate(() => window.__island.setDayTime(0.75));
    await A.waitForFunction(() => window.__island.viewmodelLighting.nightAmount === 1, { timeout: 4000 });
    await sleep(600);
    const nightInfo = await A.evaluate(() => {
      const I = window.__island, lm = I.torch.localMesh, f = lm.userData.torch.flame, core = f.getObjectByName('torch-flame-core'), emb = lm.userData.torch.ember;
      const meshes = [];
      lm.traverse((o) => {
        if (!o.isMesh || !o.material || !o.material.color) return;
        const b = o.material.userData.vmNightBase;
        meshes.push({ name: o.name || '', noTint: o.userData.noNightTint === true, matNoTint: !!(o.material.userData && o.material.userData.noNightTint), hasBase: !!b,
          color: '#' + o.material.color.getHexString(),
          ratio: b ? [o.material.color.r / b.color.r, o.material.color.g / b.color.g, o.material.color.b / b.color.b].map((v) => +v.toFixed(4)) : null });
      });
      return {
        nightAmount: I.viewmodelLighting.nightAmount, effectiveRGB: I.viewmodelLighting.effectiveRGB, lit: I.torch.lit, litLights: I.torch.litLights, localIntensity: I.torch.localIntensity,
        flameVisible: f.visible, flameColor: '#' + f.material.color.getHexString(), coreColor: '#' + core.material.color.getHexString(),
        flameNoTint: f.userData.noNightTint === true, flameMatNoTint: f.material.userData.noNightTint === true, flameHasBase: !!f.material.userData.vmNightBase,
        coreNoTint: core.userData.noNightTint === true, coreHasBase: !!core.material.userData.vmNightBase,
        emberNoTint: emb.userData.noNightTint === true, meshes,
      };
    });
    const tintedMeshes = nightInfo.meshes.filter((m) => !m.noTint && !m.matNoTint);
    const exemptMeshes = nightInfo.meshes.filter((m) => m.noTint || m.matNoTint);
    check('night viewmodel lighting: at 0.75 the world night factor is 1 and the torch flame/core/ember opt out via userData.noNightTint (colours stay #ffa62b/#fff0a8, no vmNightBase) while every ordinary torch mesh is darkened to the 24/28/38% cool tint; the lit flame stays visible',
      nightInfo.nightAmount === 1 && same(nightInfo.effectiveRGB, [0.24, 0.28, 0.38]) &&
      nightInfo.lit === true && nightInfo.flameVisible === true && nightInfo.litLights === 1 &&
      nightInfo.flameColor === dayFlame.flame && nightInfo.coreColor === dayFlame.core &&
      nightInfo.flameNoTint && nightInfo.flameMatNoTint && nightInfo.coreNoTint && nightInfo.emberNoTint && !nightInfo.flameHasBase && !nightInfo.coreHasBase &&
      exemptMeshes.length >= 4 && exemptMeshes.every((m) => m.hasBase === false && m.ratio === null) &&
      tintedMeshes.length >= 4 && tintedMeshes.every((m) => m.hasBase === true && m.ratio && near(m.ratio[0], 0.24, 0.002) && near(m.ratio[1], 0.28, 0.002) && near(m.ratio[2], 0.38, 0.002)),
      { dayFlame, nightInfo: { ...nightInfo, meshes: nightInfo.meshes.slice(0, 6) }, exemptCount: exemptMeshes.length, tintedCount: tintedMeshes.length });
    if (SHOT) {
      await A.evaluate(() => { const el = document.getElementById('chat-log'); window.__chatLogPrev2 = el ? el.style.display : null; if (el) el.style.display = 'none'; });
      await A.screenshot({ path: path.join(__dirname, 'base_game_torch_lit_night.png') });
      await A.evaluate(() => { const el = document.getElementById('chat-log'); if (el) el.style.display = window.__chatLogPrev2 || ''; });
      shotResults.night = 'base_game_torch_lit_night.png';
    }

    // ---------------------------------------------------------------------
    // 9. Remote observer: second real page in the same room sees A's lit torch
    //    state, held torch avatar model + flame and an active remote pool light.
    // ---------------------------------------------------------------------
    B = await browser.newPage();
    await B.setViewport({ width: 1280, height: 720 });
    watch(B, 'B');
    await B.goto(URL0 + '&name=Observer', { waitUntil: 'domcontentloaded', timeout: 180000 });
    await B.waitForFunction('window.__island && window.__island.multiplayer && window.__island.multiplayer.online === true', { timeout: 120000 });
    await B.waitForFunction((aid) => window.__island.multiplayer.remotePlayers.some((r) => r.id === aid), { timeout: 15000 }, spawnInfo.id);
    await sleep(600);
    await B.mouse.click(640, 360);
    await sleep(500);
    await B.evaluate(() => { window.__island.inventory.setLocked(true); });
    // Make sure both pages are at deep night and A is holding a lit torch.
    await A.bringToFront(); await sleep(250);
    const aLitBefore = await A.evaluate(() => { const T = window.__island.torch; if (!T.lit) { window.__island.inventory.selectHotbar(1); T.toggle(); } return { lit: T.lit, vm: window.__island.vm }; });
    await sleep(350);
    if (aLitBefore.lit !== true) {
      await A.evaluate(() => { window.__island.inventory.selectHotbar(1); window.__island.torch.setLit(true); });
      await sleep(350);
    }
    await B.bringToFront(); await sleep(250);
    await B.evaluate(() => { if (window.__island.viewmodelLighting.nightAmount < 1) window.__island.setDayTime(0.75); }).catch(() => {});
    await sleep(300);
    // B's own page must also be in night (the clock is shared by the room).
    const bNight = await B.evaluate(() => window.__island.viewmodelLighting.nightAmount);
    if (!(bNight === 1)) { await B.evaluate(() => window.__island.setDayTime(0.75)); await B.waitForFunction(() => window.__island.viewmodelLighting.nightAmount === 1, { timeout: 4000 }).catch(() => {}); }
    const remoteLitOk = await B.waitForFunction((aid) => {
      const I = window.__island; const r = I.multiplayer.remotePlayers.find((q) => q.id === aid);
      return !!(r && r.torchLit === true && r.tool === 'torch' && r.avatar && r.avatar.torchFlame && r.avatar.torchFlame.visible && r.avatar.tools && r.avatar.tools.torch && r.avatar.tools.torch.visible && I.torch.litLights >= 1);
    }, { timeout: 6000 }, spawnInfo.id).then(() => true).catch(() => false);
    await sleep(250);
    const remoteLit = await B.evaluate((aid) => {
      const I = window.__island, T = I.torch; const r = I.multiplayer.remotePlayers.find((q) => q.id === aid);
      const av = r ? r.avatar : null; const tip = av && av.getTorchTipWorld ? av.getTorchTipWorld(new THREE.Vector3()).toArray() : null;
      let pointLights = 0; I.scene.traverse((o) => { if (o.isPointLight) pointLights++; });
      return {
        room: I.multiplayer.room, myId: I.multiplayer.id, myVm: I.vm, myTorchLit: T.lit,
        row: r ? { id: r.id, name: r.name, tool: r.tool, torchLit: r.torchLit, avatarVisible: r.avatarVisible, x: r.x, y: r.y, z: r.z, modelTorchLit: r.model && r.model.userData ? r.model.userData.torchLit : null, rootVisible: r.model ? r.model.visible : null } : null,
        avatar: av ? { torchHeld: !!(av.tools && av.tools.torch && av.tools.torch.visible), flameVisible: !!(av.torchFlame && av.torchFlame.visible), torchLit: !!av.torchLit, _torchLit: !!av._torchLit, torchName: av.tools && av.tools.torch ? av.tools.torch.name : null, tip } : null,
        pool: { litLights: T.litLights, localIntensity: T.localIntensity, poolLen: T.pool.length, poolSize: T.poolSize, intensities: T.pool.map((l) => +l.intensity.toFixed(3)), owners: T.pool.map((l) => l.userData.torchOwner || null), distances: T.pool.map((l) => l.distance), remoteIntensity: T.intensities.remote, poolPos: T.pool.map((l) => l.position.toArray().map((v) => +v.toFixed(2))), pointLights },
      };
    }, spawnInfo.id);
    const bRemotePoolIdx = remoteLit.pool.owners.findIndex((o) => o === spawnInfo.id);
    check('remote observer (second page, same room): while A holds a lit torch, B sees remotePlayers[A].torchLit === true with tool torch, A\'s avatar holding the torch + visible flame + torchLit flags, and B\'s torch pool lights a remote slot at A\'s torch tip (distance 12, intensity ~2.55) while B\'s own slot 0 stays off',
      remoteLitOk === true && remoteLit.room === ROOM && remoteLit.myId !== spawnInfo.id && remoteLit.myVm === 'rock' && remoteLit.myTorchLit === false &&
      remoteLit.row && remoteLit.row.torchLit === true && remoteLit.row.tool === 'torch' && remoteLit.row.avatarVisible === true && remoteLit.row.rootVisible === true && remoteLit.row.modelTorchLit === true &&
      remoteLit.avatar && remoteLit.avatar.torchHeld === true && remoteLit.avatar.flameVisible === true && remoteLit.avatar.torchLit === true && remoteLit.avatar.torchName === 'held-torch' &&
      bRemotePoolIdx >= 1 && remoteLit.pool.litLights >= 1 && remoteLit.pool.localIntensity === 0 && remoteLit.pool.poolLen === 8 && remoteLit.pool.poolSize === 8 &&
      remoteLit.pool.intensities[bRemotePoolIdx] >= 2.05 && remoteLit.pool.intensities[bRemotePoolIdx] <= 2.75 && remoteLit.pool.distances[bRemotePoolIdx] === 12 &&
      remoteLit.pool.intensities[0] === 0 && remoteLit.avatar.tip && near(Math.hypot(remoteLit.pool.poolPos[bRemotePoolIdx][0] - remoteLit.avatar.tip[0], remoteLit.pool.poolPos[bRemotePoolIdx][1] - remoteLit.avatar.tip[1], remoteLit.pool.poolPos[bRemotePoolIdx][2] - remoteLit.avatar.tip[2]), 0, 0.05),
      remoteLit);

    // Place B in front of A (A turns around to face B) and screenshot the
    // observer's view of the lit torch + lit avatar at night.
    if (SHOT) {
      await A.bringToFront(); await sleep(200);
      const apos = await A.evaluate(() => {
        const I = window.__island; const p = I.player.pos;
        I.setYaw(I.yaw + Math.PI); // turn away from the tree toward B's open spot
        return { x: p.x, y: p.y, z: p.z, yaw: I.yaw };
      });
      await sleep(450);
      const astate = await A.evaluate(() => ({ pos: window.__island.player.pos.toArray(), yaw: window.__island.yaw }));
      const fx = -Math.sin(astate.yaw), fz = -Math.cos(astate.yaw);
      const bpos = { x: astate.pos[0] + fx * 4.3, z: astate.pos[2] + fz * 4.3, ax: astate.pos[0], ay: astate.pos[1], az: astate.pos[2] };
      await B.bringToFront(); await sleep(250);
      await B.evaluate(async ({ bx, bz, ax, ay, az }) => {
        const I = window.__island, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
        I.warp(bx, bz); await sleep(350);
        const e = I.camera.position; const dx = ax - e.x, dy = (ay + 1.15) - e.y, dz = az - e.z;
        I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz))); await sleep(600);
      }, { bx: bpos.x, bz: bpos.z, ax: bpos.ax, ay: bpos.ay, az: bpos.az });
      await sleep(450);
      const bShotState = await B.evaluate((aid) => {
        const I = window.__island; const r = I.multiplayer.remotePlayers.find((q) => q.id === aid);
        return { row: r ? { torchLit: r.torchLit, tool: r.tool, avatarVisible: r.avatarVisible } : null, flame: r && r.avatar ? r.avatar.torchFlame.visible : null, litLights: I.torch.litLights, night: I.viewmodelLighting.nightAmount };
      }, spawnInfo.id);
      await B.evaluate(() => { const el = document.getElementById('chat-log'); window.__bChatPrev = el ? el.style.display : null; if (el) el.style.display = 'none'; });
      await B.screenshot({ path: path.join(__dirname, 'base_game_torch_remote_observer.png') });
      await B.evaluate(() => { const el = document.getElementById('chat-log'); if (el) el.style.display = window.__bChatPrev || ''; });
      shotResults.remote = { file: 'base_game_torch_remote_observer.png', bShotState };
    }

    // A turns the torch off with a real right-click: B must see it go out.
    await A.bringToFront(); await sleep(350);
    const aBeforeOff = await A.evaluate(() => ({ lit: window.__island.torch.lit, litLights: window.__island.torch.litLights }));
    await A.mouse.click(640, 360, { button: 'right' });
    await sleep(350);
    const aOff = await A.evaluate(() => ({ lit: window.__island.torch.lit, published: window.__island.torch.published, litLights: window.__island.torch.litLights }));
    await B.bringToFront(); await sleep(300);
    const bOffOk = await B.waitForFunction((aid) => {
      const I = window.__island, r = I.multiplayer.remotePlayers.find((q) => q.id === aid);
      return !!(r && r.torchLit === false && r.avatar && r.avatar.torchFlame && r.avatar.torchFlame.visible === false && I.torch.litLights === 0);
    }, { timeout: 5000 }, spawnInfo.id).then(() => true).catch(() => false);
    await sleep(150);
    const remoteOff = await B.evaluate((aid) => {
      const I = window.__island, r = I.multiplayer.remotePlayers.find((q) => q.id === aid);
      return { row: r ? { torchLit: r.torchLit, tool: r.tool, modelTorchLit: r.model && r.model.userData ? r.model.userData.torchLit : null } : null, flame: r && r.avatar ? r.avatar.torchFlame.visible : null, torchHeld: r && r.avatar && r.avatar.tools && r.avatar.tools.torch ? r.avatar.tools.torch.visible : null, litLights: I.torch.litLights, pool: I.torch.pool.map((l) => l.intensity), owners: I.torch.pool.map((l) => l.userData.torchOwner || null) };
    }, spawnInfo.id);
    check('A real right-click OFF is replicated: B sees torchLit false, A\'s avatar flame hidden and every torch-pool light back at intensity 0 (litLights 0); A itself reports lit/published false and a dark pool',
      aBeforeOff.lit === true && aBeforeOff.litLights === 1 && aOff.lit === false && aOff.published === false && aOff.litLights === 0 &&
      bOffOk === true && remoteOff.row && remoteOff.row.torchLit === false && remoteOff.row.modelTorchLit === false && remoteOff.flame === false &&
      remoteOff.litLights === 0 && remoteOff.pool.every((v) => v === 0) && remoteOff.owners.every((o) => !o),
      { aBeforeOff, aOff, bOffOk, remoteOff });

    // A lights it again, then switches away to the rock while lit: B sees the
    // avatar switch tool, torch off, flame hidden and the light extinguish;
    // pulling the torch back out again stays off for both.
    await A.bringToFront(); await sleep(100);
    await A.evaluate(() => { window.__island.inventory.selectHotbar(1); });
    await sleep(250);
    await A.mouse.click(640, 360, { button: 'right' });
    await sleep(350);
    const aReLit = await A.evaluate(() => ({ lit: window.__island.torch.lit, litLights: window.__island.torch.litLights }));
    await A.evaluate(() => window.__island.inventory.selectHotbar(0));
    await sleep(400);
    const aSwitched = await A.evaluate(() => ({ vm: window.__island.vm, lit: window.__island.torch.lit, published: window.__island.torch.published, litLights: window.__island.torch.litLights }));
    await B.bringToFront(); await sleep(300);
    const bSwitchOk = await B.waitForFunction((aid) => {
      const I = window.__island, r = I.multiplayer.remotePlayers.find((q) => q.id === aid);
      return !!(r && r.torchLit === false && r.tool === 'rock' && r.avatar && r.avatar.torchFlame && r.avatar.torchFlame.visible === false && I.torch.litLights === 0);
    }, { timeout: 5000 }, spawnInfo.id).then(() => true).catch(() => false);
    await sleep(150);
    const remoteSwitch = await B.evaluate((aid) => {
      const I = window.__island, r = I.multiplayer.remotePlayers.find((q) => q.id === aid);
      return { row: r ? { torchLit: r.torchLit, tool: r.tool, modelTorchLit: r.model && r.model.userData ? r.model.userData.torchLit : null } : null, flame: r && r.avatar ? r.avatar.torchFlame.visible : null, torchHeld: r && r.avatar && r.avatar.tools && r.avatar.tools.torch ? r.avatar.tools.torch.visible : null, rockHeld: r && r.avatar && r.avatar.tools && r.avatar.tools.rock ? r.avatar.tools.rock.visible : null, litLights: I.torch.litLights, pool: I.torch.pool.map((l) => l.intensity) };
    }, spawnInfo.id);
    // A pulls the torch back out: must start off on both pages.
    await A.bringToFront(); await A.evaluate(() => window.__island.inventory.selectHotbar(1)); await sleep(400);
    const aBackOut = await A.evaluate(() => ({ vm: window.__island.vm, lit: window.__island.torch.lit, published: window.__island.torch.published, flame: window.__island.torch.localMesh && window.__island.torch.localMesh.userData.torch.flame.visible, litLights: window.__island.torch.litLights }));
    await B.bringToFront(); await sleep(300);
    const bBackOk = await B.waitForFunction((aid) => {
      const I = window.__island, r = I.multiplayer.remotePlayers.find((q) => q.id === aid);
      return !!(r && r.tool === 'torch' && r.torchLit === false && r.avatar && r.avatar.torchFlame && r.avatar.torchFlame.visible === false && I.torch.litLights === 0);
    }, { timeout: 5000 }, spawnInfo.id).then(() => true).catch(() => false);
    await sleep(150);
    const remoteBack = await B.evaluate((aid) => {
      const I = window.__island, r = I.multiplayer.remotePlayers.find((q) => q.id === aid);
      return { row: r ? { torchLit: r.torchLit, tool: r.tool } : null, flame: r && r.avatar ? r.avatar.torchFlame.visible : null, torchHeld: r && r.avatar && r.avatar.tools && r.avatar.tools.torch ? r.avatar.tools.torch.visible : null, avatarTorchLit: r && r.avatar ? !!r.avatar.torchLit : null, litLights: I.torch.litLights, pool: I.torch.pool.map((l) => l.intensity) };
    }, spawnInfo.id);
    check('A switching away while lit (and A re-equipping the torch): B sees the avatar drop to the rock, torchLit false, flame hidden and pool light off; when A pulls the torch back out it is still unlit on both pages (remote torchLit false, flame hidden, litLights 0)',
      aReLit.lit === true && aReLit.litLights === 1 && aSwitched.vm === 'rock' && aSwitched.lit === false && aSwitched.published === false && aSwitched.litLights === 0 &&
      bSwitchOk === true && remoteSwitch.row && remoteSwitch.row.torchLit === false && remoteSwitch.row.tool === 'rock' && remoteSwitch.row.modelTorchLit === false && remoteSwitch.flame === false && remoteSwitch.torchHeld === false && remoteSwitch.rockHeld === true && remoteSwitch.litLights === 0 && remoteSwitch.pool.every((v) => v === 0) &&
      aBackOut.vm === 'torch' && aBackOut.lit === false && aBackOut.published === false && aBackOut.flame === false && aBackOut.litLights === 0 &&
      bBackOk === true && remoteBack.row && remoteBack.row.tool === 'torch' && remoteBack.row.torchLit === false && remoteBack.flame === false && remoteBack.torchHeld === true && remoteBack.avatarTorchLit === false && remoteBack.litLights === 0,
      { aReLit, aSwitched, bSwitchOk, remoteSwitch, aBackOut, bBackOk, remoteBack });

    check('no console or page errors on either real page across the whole probe (A: tools/yields/torch/screenshots; B: remote observer)',
      errors.length === 0, errors.slice(0, 8));

    if (SHOT) console.log('SCREENSHOTS ' + JSON.stringify({ ...shotResults, dir: __dirname }));
  } catch (e) {
    check('probe completed without exception: ' + (e && e.message ? e.message : String(e)), false, e && e.stack ? String(e.stack).slice(0, 1500) : undefined);
  } finally {
    try { if (B) await B.close(); } catch (e) { /* ignore */ }
    try { if (browser) await browser.close(); } catch (e) { /* ignore */ }
  }
  const passed = checks.filter(Boolean).length;
  console.log('SUMMARY ' + passed + '/' + checks.length + (passed === checks.length ? ' ALL PASS' : ' FAILURES'));
  process.exit(passed === checks.length ? 0 : 1);
})();
