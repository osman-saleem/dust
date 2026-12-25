// Base-game prerequisites browser probe: Sleeping Bags (ground/foundation
// placement, meshes, death list, hold-E radial rename/give, cooldown + 100 m
// propagation, bag + random-beach respawn, Hammer pickup/redeploy) and Tool
// Cupboard (foundation-only placement, no-overlap spacing, E tap / hold-E
// radial authorization, clear, build/pickup gate + rollback, persistence).
//
// Real Edge (headless shell) via the shared virtual-input wrapper. Two pages
// in one browser context: A is the persistent ME owner, B is a fresh extra-tab
// player. Both connect over loopback (operator) and share one isolated room.
//
// Run (own server on a non-8021 port):
//   DUST_STATE_FILE=.qwen/scratch/probe-bags/state.json node server.js 8163
//   BASE_URL=http://localhost:8163 SHOT=1 node dbg/base_game_bags_cupboard_browser.js
'use strict';
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const SHOT = process.env.SHOT === '1';
const ROOM = 'basegamebagscupboard_' + Date.now();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const checks = [];
let pass = 0, fail = 0;
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok });
  if (ok) pass++; else fail++;
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (!ok && detail !== undefined ? ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 1900); } catch (e) { return String(detail); } })() : ''));
}
function note(label, detail) {
  console.log('NOTE ' + label + (detail !== undefined ? ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 900); } catch (e) { return String(detail); } })() : ''));
}
async function waitFor(page, fn, arg, timeout = 7000) {
  try { await page.waitForFunction(fn, { timeout, polling: 50 }, arg); return true; } catch (e) { return false; }
}
const ev = (p, fn, arg) => p.page.evaluate(fn, arg);
async function front(p, ms = 160) {
  await p.page.bringToFront();
  await p.page.waitForFunction('document.visibilityState === "visible"', { timeout: 1500 }).catch(() => {});
  await sleep(ms);
}
async function shot(page, name) {
  if (!SHOT) return;
  await page.screenshot({ path: path.join(__dirname, name) });
  console.log('SHOT ' + name);
}
// Real left-button hammer swing at the screen centre. The virtual mouse reports
// movement deltas, so first park it at the centre (that move may turn the
// camera), then re-aim at the target, then press/release without moving.
async function swingAt(p, uid, stand, kind, dy) {
  await front(p);
  await p.page.mouse.move(640, 360);
  await sleep(80);
  const aim = await ev(p, ({ uid, stand, kind, dy }) => window.__pb.aimUid(uid, stand[0], stand[1], kind, dy, 'hammer'), { uid, stand, kind, dy });
  await p.page.mouse.down(); await sleep(45); await p.page.mouse.up();
  return aim;
}
function sorted3(a) { return a.slice().sort((x, y) => x - y); }
function parseClock(s) { const m = /Cooldown\s+(\d+):(\d\d)/.exec(String(s || '')); return m ? Number(m[1]) * 60 + Number(m[2]) : null; }
function invTotal(slots, id) { let n = 0; for (const s of slots || []) if (s && s.id === id) n += s.count; return n; }

// Page-side helpers installed on window.__pb so every evaluate can reuse them.
async function installHelpers(p) {
  await p.page.evaluate(() => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const cnt = (id) => { let n = 0; for (const s of __island.inventory.slots) if (s && s.id === id) n += s.count; return n; };
    const hotbarFor = (id) => { const i = __island.inventory.slots.findIndex((s) => s && s.id === id); return i >= 24 && i < 30 ? i - 24 : -1; };
    const total = (id) => cnt(id);
    // Live deploy records use netUid (not the bagInfo `uid` projection); these
    // helpers give plain serializable info objects for returning over evaluate.
    const uidOf = (q) => q ? (q.netUid || (((q.netOwner || q.owner) || __island.multiplayer.id) + ':e' + q.id)) : null;
    const bagRec = (q) => q ? { uid: uidOf(q), id: q.id, name: q.name || 'Sleeping Bag', owner: q.netOwner || q.owner || null,
      cooldownUntil: Number(q.cooldownUntil) || 0, x: q.x, z: q.z, base: q.base, yaw: Number(q.yaw) || 0,
      hostId: q.hostId != null ? q.hostId : null, supportType: q.supportType || 'ground', width: q.width, depth: q.depth, height: q.height } : null;
    const cupRec = (q) => q ? { uid: uidOf(q), id: q.id, name: 'Tool Cupboard', owner: q.netOwner || q.owner || null,
      authorized: Array.isArray(q.authorized) ? q.authorized.slice() : [], x: q.x, z: q.z, base: q.base,
      hostId: q.hostId != null ? q.hostId : null, supportType: q.supportType || '', width: q.width, depth: q.depth, height: q.height,
      colliderActive: !!q.colliderActive } : null;
    const aimAt = async (tx, ty, tz, standX, standZ, settle = 250) => {
      const I = __island;
      if (Number.isFinite(standX) && Number.isFinite(standZ)) {
        I.warp(standX, standZ); I.player.vel.set(0, 0, 0); I.tick(0.001);
        await sleep(settle);
      }
      const e = I.camera.position;
      const dx = tx - e.x, dy = ty - e.y, dz = tz - e.z;
      I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
      await sleep(settle);
      if (I.deploy && I.deploy.update) I.deploy.update(0);
    };
    // Aim at a placed deployable by uid from a stand point, trying a few
    // height offsets so a low bag / tall cupboard is reliably under the
    // crosshair. mode: 'under' (deployExtras.underCrosshair().<kind>),
    // 'chest' (deploy.chestUnderCrosshair()), 'hammer' (pickup.target()).
    const aimUid = async (uid, standX, standZ, kind, targetDy, mode) => {
      const I = __island;
      const rec = (I.deploy.placed || []).find((q) => ((q.netUid || (I.multiplayer.id + ':e' + q.id))) === uid);
      if (!rec) return { ok: false, reason: 'no_rec' };
      const base = Number(rec.base) || 0;
      const dys = [targetDy, targetDy + 0.1, targetDy - 0.07, targetDy + 0.2, targetDy - 0.13, targetDy + 0.3];
      for (const dy of dys) {
        await aimAt(rec.x, base + dy, rec.z, standX, standZ, 230);
        if (mode === 'hammer') {
          const t = I.pickup && I.pickup.target ? I.pickup.target() : null;
          if (t && t.uid === uid) return { ok: true, dy, target: t };
        } else if (mode === 'chest') {
          const c = I.deploy.chestUnderCrosshair ? I.deploy.chestUnderCrosshair() : null;
          if (c === rec) return { ok: true, dy, chest: { id: c.id, uid: c.netUid || null, x: c.x, z: c.z } };
        } else {
          const u = I.deployExtras.underCrosshair();
          if (u && u[kind] && u[kind].uid === uid) return { ok: true, dy, under: u[kind] };
        }
      }
      return { ok: false, reason: 'not_under_crosshair', rec: { id: rec.id, uid, x: rec.x, z: rec.z, base: rec.base } };
    };
    const radialInfo = (kind) => {
      const I = __island;
      const API = kind === 'bag' ? I.bags : I.cupboards;
      const wedges = [...document.querySelectorAll('#radial .wedge.action')];
      const cs = (sel) => { const el = document.querySelector(sel); return el ? getComputedStyle(el) : null; };
      const rect = (el) => { const r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), bottom: Math.round(r.bottom) }; };
      const hiW = wedges.find((w) => w.classList.contains('hi')) || null;
      const ringS = cs('#radialfx .ring'), hubS = cs('#radialfx .hub');
      const hubSvg = document.querySelector('#radialfx .hub .ic svg');
      const wedgeSvg = document.querySelector('#radial .wedge .ic svg');
      const hiPlate = hiW ? hiW.querySelector('.plate') : null;
      const hiLbl = hiW ? hiW.querySelector('.lbl') : null;
      const hiSvg = hiW ? hiW.querySelector('.ic svg') : null;
      const hs = hiPlate ? getComputedStyle(hiPlate) : null;
      const unselPlate = wedges[0] ? getComputedStyle(wedges[0].querySelector('.plate')) : null;
      const selected = hiW ? {
        idx: hiW.dataset.idx, actionKey: hiW.dataset.actionKey || null,
        plateDisplay: hs.display, plateBg: hs.backgroundImage || hs.backgroundColor, plateColor: hs.backgroundColor,
        plateClip: hs.clipPath, lblColor: hiLbl ? getComputedStyle(hiLbl).color : null,
        svgColor: hiSvg ? getComputedStyle(hiSvg).color : null, svgWidth: hiSvg ? getComputedStyle(hiSvg).width : null,
        label: hiLbl ? hiLbl.textContent : null,
      } : null;
      const visible = (w) => {
        const lbl = w.querySelector('.lbl'); if (!lbl) return false;
        const s = getComputedStyle(lbl); const b = lbl.getBoundingClientRect(); const wr = w.getBoundingClientRect();
        return s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0.05 && b.width > 0 && b.height > 0 && b.right > 0 && b.bottom > 0 && b.left < innerWidth && b.top < innerHeight && wr.width > 0;
      };
      return {
        kind, open: !!API.radialOpen, hi: API.radialHi, count: wedges.length,
        labels: wedges.map((w) => (w.querySelector('.lbl') || {}).textContent || ''),
        roles: wedges.map((w) => w.getAttribute('role')),
        ariaLabels: wedges.map((w) => w.getAttribute('aria-label')),
        ariaDisabled: wedges.map((w) => w.getAttribute('aria-disabled')),
        actionKeys: wedges.map((w) => w.dataset.actionKey || ''),
        enabledFlags: wedges.map((w) => w.dataset.enabled),
        disabledClass: wedges.map((w) => w.classList.contains('disabled')),
        hiClass: wedges.map((w) => w.classList.contains('hi')),
        labelsVisible: wedges.map(visible),
        rects: wedges.map(rect),
        hubNm: (document.querySelector('#radialfx .hub .nm') || {}).textContent || '',
        hubDs: (document.querySelector('#radialfx .hub .ds') || {}).textContent || '',
        hubIcon: !!document.querySelector('#radialfx .hub .ic svg'),
        ring: ringS ? { width: ringS.width, height: ringS.height, radius: ringS.borderRadius, bg: ringS.backgroundImage, shadow: ringS.boxShadow } : null,
        hub: hubS ? { width: hubS.width, height: hubS.height, radius: hubS.borderRadius, bg: hubS.backgroundColor, bgImage: hubS.backgroundImage, shadow: hubS.boxShadow } : null,
        hubIconColor: hubSvg ? getComputedStyle(hubSvg).color : null,
        hubIconWidth: hubSvg ? getComputedStyle(hubSvg).width : null,
        wedgeIconColor: wedgeSvg ? getComputedStyle(wedgeSvg).color : null,
        wedgeIconWidth: wedgeSvg ? getComputedStyle(wedgeSvg).width : null,
        unselPlateDisplay: unselPlate ? unselPlate.display : null,
        unselPlateBg: unselPlate ? (unselPlate.backgroundImage || unselPlate.backgroundColor) : null,
        selected,
        radialDisplay: getComputedStyle(document.getElementById('radial')).display,
        fxDisplay: getComputedStyle(document.getElementById('radialfx')).display,
        cursorDisplay: getComputedStyle(document.getElementById('radial-cursor')).display,
        radialAriaHidden: document.getElementById('radial').getAttribute('aria-hidden'),
        radialRole: document.getElementById('radial').getAttribute('role'),
        bodyRadialOpen: document.body.classList.contains('radial-open'),
        dialogOpen: !!(I.bags && I.bags.dialogOpen),
        radialRec: API.radialRec ? { uid: API.radialRec.uid, name: API.radialRec.name, owner: API.radialRec.owner, authorized: API.radialRec.authorized } : null,
        overlayOpen: I.deployExtras.overlayOpen,
      };
    };
    const beachInfo = (f1) => {
      const I = __island, p = I.player.pos, x = p.x, z = p.z;
      const h = I.sampleTerrain(x, z);
      let maxSlope = 0;
      for (const [dx, dz] of [[1.2, 0], [-1.2, 0], [0, 1.2], [0, -1.2]]) maxSlope = Math.max(maxSlope, Math.abs(I.sampleTerrain(x + dx, z + dz) - h) / 1.2);
      const len = Math.hypot(x, z) || 1, ox = x / len, oz = z / len;
      let seaDist = -1;
      for (let d = 4; d <= 160; d += 4) { if (I.sampleTerrain(x + ox * d, z + oz * d) < 0.2) { seaDist = d; break; } }
      return { x: +x.toFixed(2), z: +z.toFixed(2), y: +p.y.toFixed(2), h: +h.toFixed(2), maxSlope: +maxSlope.toFixed(3), seaDist, distBase: f1 ? +Math.hypot(x - f1.x, z - f1.z).toFixed(1) : null, r: +Math.hypot(x, z).toFixed(1) };
    };
    window.__pb = { sleep, cnt, total, hotbarFor, uidOf, bagRec, cupRec, aimAt, aimUid, radialInfo, beachInfo };
  });
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  let A = null, B = null;
  let aId = '', bId = '', aToken = '', bToken = '';
  let f1 = null, f2 = null;
  let g1 = null, g2 = null, g3 = null, g4 = null, b0 = null;
  let g1Stand = null, g3Stand = null, b0Stand = null;
  let gateCand = null;
  try {
    // ======================= 0. pages, identity, inventory ====================
    async function openPage(label) {
      const page = await browser.newPage();
      await page.setViewport({ width: 1280, height: 720 });
      const errs = [];
      page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
      page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
      await page.goto(`${BASE}/index.html?room=${ROOM}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
      await page.waitForFunction('window.__island && window.__island.multiplayer && window.__island.multiplayer.online === true', { timeout: 90000 });
      await sleep(650);
      const p = { page, errs, label };
      await installHelpers(p);
      return p;
    }
    async function give(p, items) {
      for (const [id, count] of items) {
        await ev(p, ({ id, count }) => { __island.multiplayer.sendChat('/give ' + id + ' ' + count); }, { id, count });
        await sleep(150);
      }
      await sleep(280);
    }
    async function rawOp(p, op, payload) {
      return ev(p, ({ op, payload }) => { const c = __island.multiplayer.client; return !!(c && typeof c.op === 'function' && c.op(op, payload)); }, { op, payload });
    }
    async function snap(p) {
      return ev(p, () => {
        const I = __island;
        return {
          id: I.multiplayer.id, name: I.multiplayer.name, operator: I.multiplayer.operator === true, token: I.multiplayer.playerToken,
          localToken: localStorage.getItem('dust.playerToken') || '', inv: I.inventory.slots.map((s, i) => s ? { i, id: s.id, count: s.count } : null).filter(Boolean),
          vm: I.vm, selected: I.inventory.selected,
        };
      });
    }
    A = await openPage('A');
    A.page.mouse.x = 640; A.page.mouse.y = 360;
    await front(A, 200);
    const a0 = await snap(A);
    aId = a0.id; aToken = a0.token;
    check('A fresh join: host-local operator, persistent ME token, exactly Rock+Torch starter kit, Rock held and selected',
      a0.operator && /^pt_/.test(aToken) && a0.inv.length === 2 && a0.inv[0].i === 24 && a0.inv[0].id === 'rock' && a0.inv[0].count === 1 &&
      a0.inv[1].i === 25 && a0.inv[1].id === 'torch' && a0.inv[1].count === 1 && a0.vm === 'rock' && a0.selected === 0, a0);
    await ev(A, () => { __island.multiplayer.rename('Alice'); });
    await waitFor(A.page, () => __island.multiplayer.name === 'Alice', null, 4000);

    B = await openPage('B');
    B.page.mouse.x = 640; B.page.mouse.y = 360;
    await front(B, 200);
    const b0s = await snap(B);
    bId = b0s.id; bToken = b0s.token;
    await ev(B, () => { __island.multiplayer.rename('Bob'); });
    await waitFor(B.page, () => __island.multiplayer.name === 'Bob', null, 4000);
    const bNamed = await snap(B), aNamed = await snap(A);
    check('B is a second-tab player: distinct stable id/token, loopback operator, starter kit; Alice/Bob display names are set on both',
      bId !== aId && bToken !== aToken && b0s.operator && bNamed.name === 'Bob' && aNamed.name === 'Alice' && b0s.inv.length === 2 && b0s.inv[0].id === 'rock' && b0s.inv[1].id === 'torch', { aId, bId, bNamed });

    await front(A);
    await give(A, [['sleeping_bag', 4], ['tool_cupboard', 2], ['hammer', 1], ['chest', 2], ['build_plan', 2], ['wood', 3000]]);
    const aInv = await snap(A);
    check('/give grants to A: 4 sleeping bags, 2 tool cupboards, 1 hammer, 2 chests, 2 build plans, 3000 wood in hotbar order 24..29 + upper slots',
      invTotal(aInv.inv, 'sleeping_bag') === 4 && invTotal(aInv.inv, 'tool_cupboard') === 2 && invTotal(aInv.inv, 'hammer') === 1 &&
      invTotal(aInv.inv, 'chest') === 2 && invTotal(aInv.inv, 'build_plan') === 2 && invTotal(aInv.inv, 'wood') === 3000 &&
      aInv.inv.find((s) => s.i === 24).id === 'rock' && aInv.inv.find((s) => s.i === 25).id === 'torch' &&
      aInv.inv.find((s) => s.i === 26).id === 'sleeping_bag' && aInv.inv.find((s) => s.i === 26).count === 4 &&
      aInv.inv.find((s) => s.i === 27).id === 'tool_cupboard' && aInv.inv.find((s) => s.i === 28).id === 'hammer' && aInv.inv.find((s) => s.i === 29).id === 'chest', aInv);

    await front(B);
    await give(B, [['sleeping_bag', 1], ['hammer', 1], ['chest', 1], ['build_plan', 1], ['wood', 600]]);
    const bInv = await snap(B);
    check('B has its own bag, hammer, chest, building plan and wood; bag/hammer/chest sit on B hotbar slots 26/27/28',
      invTotal(bInv.inv, 'sleeping_bag') === 1 && invTotal(bInv.inv, 'hammer') === 1 && invTotal(bInv.inv, 'chest') === 1 &&
      invTotal(bInv.inv, 'build_plan') === 1 && invTotal(bInv.inv, 'wood') === 600 &&
      bInv.inv.find((s) => s.i === 26).id === 'sleeping_bag' && bInv.inv.find((s) => s.i === 27).id === 'hammer' && bInv.inv.find((s) => s.i === 28).id === 'chest', bInv);

    // ======================= 1. two foundations 21-30 m apart ================
    await front(A);
    const builds = await ev(A, () => {
      const I = __island, B = I.build, p = I.player.pos;
      const seen = new Set(), placed = [], tried = [];
      const tryAt = (x, z) => {
        const k = x + ',' + z; if (seen.has(k)) return; seen.add(k);
        const f = B.placeAt('foundation_sq', { type: 'foundation_sq', x, z, yaw: 0 });
        if (f.ok) placed.push({ x: f.piece.x, z: f.piece.z, top: f.piece.maxY, id: f.piece.id, uid: f.piece.netUid || null, nid: f.piece.netNid || f.piece.id });
        else tried.push([x, z, f.reason || (typeof f.reason === 'string' ? f.reason : JSON.stringify(f.reason))]);
      };
      const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]];
      for (let r = 0; r <= 30 && placed.length < 1; r += 3) for (const [ax, az] of dirs) {
        if (placed.length >= 1) break;
        tryAt(Math.round((p.x + ax * (r + 3)) / 3) * 3, Math.round((p.z + az * (r + 3)) / 3) * 3);
      }
      if (!placed.length) tryAt(Math.round(p.x / 3) * 3, Math.round(p.z / 3) * 3);
      if (placed.length) {
        const f = placed[0], cands = [];
        for (let dx = -30; dx <= 30; dx += 3) for (let dz = -30; dz <= 30; dz += 3) {
          const d = Math.hypot(dx, dz); if (d < 21 || d > 30) continue;
          cands.push([f.x + dx, f.z + dz, Math.abs(d - 24)]);
        }
        cands.sort((a, b) => a[2] - b[2] || (b[0] + b[1]) - (a[0] + a[1]));
        for (const [x, z] of cands) { if (placed.length >= 2) break; tryAt(x, z); }
      }
      return { placed, tried: tried.slice(0, 12), dist: placed.length === 2 ? +Math.hypot(placed[0].x - placed[1].x, placed[0].z - placed[1].z).toFixed(2) : null };
    });
    f1 = builds.placed[0] || null; f2 = builds.placed[1] || null;
    const woodCharged = await waitFor(A.page, () => { let w = 0; for (const s of __island.inventory.slots) if (s && s.id === 'wood') w += s.count; return w === 2600; }, null, 6000);
    const bBuildsOk = await waitFor(B.page, () => __island.build.pieces.length === 2, null, 6000);
    check('A builds two square foundations with __island.build.placeAt 21-30 m apart; B sees both; A is charged 2x200 wood (3000->2600)',
      builds.placed.length === 2 && builds.dist >= 21 && builds.dist <= 30 && !!f1 && !!f2 && f1.id !== f2.id && woodCharged && bBuildsOk,
      { builds, woodCharged, bBuildsOk });
    await front(A);
    await ev(A, () => { __island.inventory.setLocked(true); document.getElementById('overlay').style.display = 'none'; });
    await sleep(220);

    // ======================= 2. sleeping bags: ground, foundation, far, B's ==
    // --- G1: ground bag near F1 ---
    const gscan1 = await ev(A, ({ f1, f2 }) => {
      const I = __island; const out = [];
      for (let r = 6; r <= 20 && out.length < 40; r += 1) for (let a = 0; a < 32; a++) {
        const ang = a * Math.PI / 16;
        const x = Math.round((f1.x + Math.cos(ang) * r) * 4) / 4, z = Math.round((f1.z + Math.sin(ang) * r) * 4) / 4;
        if (Math.abs(x - f2.x) < 3 && Math.abs(z - f2.z) < 3) continue;
        if (Math.abs(x - f1.x) <= 1.8 && Math.abs(z - f1.z) <= 1.8) continue;
        const c = I.deployExtras.groundCandidateAt(x, z, Math.atan2(x - f1.x, z - f1.z), 0);
        if (c && c.valid) out.push({ x, z, base: +c.base.toFixed(3), r: +r.toFixed(1), yaw: +c.yaw.toFixed(3) });
      }
      out.sort((p, q) => p.r - q.r || p.x - q.x || p.z - q.z);
      return out;
    }, { f1, f2 });
    const g1c = gscan1[0];
    let g1r = null, g1uid = '';
    if (g1c) {
      g1r = await ev(A, async ({ c, dx, dz, hotbar }) => {
        const I = __island;
        const len = Math.hypot(dx, dz) || 1, ux = dx / len, uz = dz / len;
        const stand = [c.x + ux * 2.5, c.z + uz * 2.5];
        const baseYaw = Math.atan2(ux, uz);
        const pre = I.deployExtras.groundCandidateAt(c.x, c.z, baseYaw, 0);
        const cnt = (id) => { let n = 0; for (const s of I.inventory.slots) if (s && s.id === id) n += s.count; return n; };
        const invBefore = cnt('sleeping_bag');
        I.inventory.selectHotbar(hotbar);
        I.warp(stand[0], stand[1]); I.player.vel.set(0, 0, 0); I.tick(0.001);
        await window.__pb.sleep(300);
        const e = I.camera.position;
        const ddx = c.x - e.x, ddz = c.z - e.z, ddy = c.base + 0.03 - e.y;
        I.setYaw(Math.atan2(-ddx, -ddz)); I.setPitch(Math.atan2(ddy, Math.hypot(ddx, ddz)));
        await window.__pb.sleep(320); I.deploy.update(0);
        const pv = I.deploy.preview;
        const out = { stand, baseYaw: +baseYaw.toFixed(3), preValid: !!(pre && pre.valid), preReason: pre && pre.reason || null,
          vm: I.vm, held: I.deploy.held(), ghost: I.deploy.ghostVisible, ghostKind: I.deploy.ghostKind, invBefore,
          pv: pv && { type: pv.type, valid: !!pv.valid, reason: pv.reason || null, x: +pv.x.toFixed(3), z: +pv.z.toFixed(3), base: +pv.base.toFixed(3), yaw: +pv.yaw.toFixed(3), supportType: pv.supportType, hostId: pv.hostId, w: pv.width, d: pv.depth, h: pv.height } };
        if (pv && pv.valid && pv.type === 'sleeping_bag') out.ok = I.deploy.place(); else out.ok = false;
        out.after = I.bags.all.length; out.invAfter = cnt('sleeping_bag');
        const rec = I.deploy.placed.filter((q) => q.type === 'sleeping_bag').slice(-1)[0];
        if (rec && out.ok) {
          const oldYaw = rec.group.rotation.y;
          rec.group.rotation.y = 0; rec.group.updateMatrixWorld(true);
          const box = new THREE.Box3().setFromObject(rec.group); const size = box.getSize(new THREE.Vector3());
          rec.group.rotation.y = oldYaw; rec.group.updateMatrixWorld(true);
          out.rec = window.__pb.bagRec(rec); out.uid = window.__pb.uidOf(rec);
          out.spec = { w: rec.width, d: rec.depth, h: rec.height };
          out.mesh = { kids: rec.group.children.length, size: [+size.x.toFixed(3), +size.y.toFixed(3), +size.z.toFixed(3)], model: rec.group.userData.sleepingBagModel === true, modelType: rec.group.userData.modelType || null, groupName: rec.group.name };
        }
        return out;
      }, { c: g1c, dx: g1c.x - f1.x, dz: g1c.z - f1.z, hotbar: 2 });
      g1 = g1r && g1r.rec; g1uid = g1r && g1r.uid ? g1r.uid : ''; g1Stand = g1r ? g1r.stand : null;
    }
    const g1sz = g1r && g1r.mesh ? sorted3(g1r.mesh.size) : null;
    check('ground bag: groundCandidateAt finds clear dry ground, warp/aim previews a valid ground ghost, deploy.place() consumes one bag and records owner/type/name/cooldown 0',
      !!g1r && g1r.preValid && !!g1r.pv && g1r.pv.valid && g1r.pv.type === 'sleeping_bag' && g1r.pv.reason === null && g1r.ghost === true && g1r.ghostKind === 'sleeping_bag' &&
      g1r.vm === 'sleeping_bag' && g1r.held === 'sleeping_bag' && g1r.pv.supportType === 'ground' && g1r.pv.hostId === null && g1r.ok === true &&
      g1r.invBefore === 4 && g1r.invAfter === 3 && g1r.after === 1 && !!g1 &&
      g1.owner === aId && g1.name === 'Sleeping Bag' && g1.cooldownUntil === 0 && g1.supportType === 'ground' && g1.hostId === null &&
      Math.abs(g1.x - g1r.pv.x) < 0.002 && Math.abs(g1.z - g1r.pv.z) < 0.002 && Math.abs(g1.base - g1r.pv.base) < 0.002, g1r);
    check('ground bag carries a real multi-mesh model in the scene (~0.95 x 1.9 x 0.26 m) and spec dims match the shared rule table',
      !!g1r && !!g1r.mesh && g1r.mesh.kids === 38 && g1r.mesh.model === true && g1r.mesh.modelType === 'sleeping-bag' &&
      g1r.spec.w === 0.95 && g1r.spec.d === 1.9 && g1r.spec.h === 0.26 && !!g1sz &&
      Math.abs(g1sz[0] - 0.26) < 0.04 && Math.abs(g1sz[1] - 0.94) < 0.08 && Math.abs(g1sz[2] - 1.9) < 0.12, g1r && { mesh: g1r.mesh, spec: g1r.spec, sorted: g1sz });
    const bG1 = g1uid ? await ev(B, (uid) => { const b = __island.bags.all.find((x) => __pb.uidOf(x) === uid); return b ? { ...__pb.bagRec(b), x: +b.x.toFixed(3), z: +b.z.toFixed(3), base: +b.base.toFixed(3), list: __island.bags.all.length, placed: __island.deploy.sleepingBags.length } : null; }, g1uid) : null;
    check('B sees the ground bag replicated: same uid/owner/name/position, in bags.all and deploy.sleepingBags',
      !!bG1 && bG1.uid === g1uid && bG1.owner === aId && bG1.name === 'Sleeping Bag' && bG1.x === +g1.x.toFixed(3) && bG1.z === +g1.z.toFixed(3) && bG1.base === +g1.base.toFixed(3) && bG1.list === 1 && bG1.placed === 1, bG1);

    // --- G2: bag on foundation F1 (left of the later cupboard spot) ---
    const g2tx = +(f1.x - 0.65).toFixed(2), g2tz = +f1.z.toFixed(2);
    const g2r = await ev(A, async ({ f1, tx, tz, hotbar }) => {
      const I = __island;
      const cnt = (id) => { let n = 0; for (const s of I.inventory.slots) if (s && s.id === id) n += s.count; return n; };
      const invBefore = cnt('sleeping_bag');
      I.inventory.selectHotbar(hotbar);
      const sx = tx, sz = f1.z + 2.7;
      I.warp(sx, sz); I.player.vel.set(0, 0, 0); I.tick(0.001);
      await window.__pb.sleep(300);
      const e = I.camera.position;
      const dx = tx - e.x, dz = tz - e.z, dy = f1.top + 0.02 - e.y;
      I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
      await window.__pb.sleep(320); I.deploy.update(0);
      const pv = I.deploy.preview;
      const out = { stand: [sx, sz], invBefore, ghost: I.deploy.ghostVisible, ghostKind: I.deploy.ghostKind,
        pv: pv && { type: pv.type, valid: !!pv.valid, reason: pv.reason || null, x: +pv.x.toFixed(3), z: +pv.z.toFixed(3), base: +pv.base.toFixed(3), yaw: +pv.yaw.toFixed(3), supportType: pv.supportType, hostId: pv.hostId, w: pv.width, d: pv.depth, h: pv.height } };
      if (pv && pv.valid && pv.type === 'sleeping_bag') out.ok = I.deploy.place(); else out.ok = false;
      out.after = I.bags.all.length; out.invAfter = cnt('sleeping_bag');
      const rec = I.deploy.placed.filter((q) => q.type === 'sleeping_bag').slice(-1)[0];
      if (rec && out.ok) {
        out.rec = window.__pb.bagRec(rec); out.uid = window.__pb.uidOf(rec);
        out.spec = { w: rec.width, d: rec.depth, h: rec.height };
        out.mesh = { kids: rec.group.children.length, model: rec.group.userData.sleepingBagModel === true };
        out.hostId = rec.hostId != null ? rec.hostId : null; out.supportId = rec.supportId != null ? rec.supportId : null; out.base = rec.base;
      }
      return out;
    }, { f1, tx: g2tx, tz: g2tz, hotbar: 2 });
    g2 = g2r && g2r.rec;
    const g2uid = g2r && g2r.uid ? g2r.uid : '';
    const bG2ok = g2uid ? await waitFor(B.page, (uid) => __island.bags.all.some((b) => __pb.uidOf(b) === uid), g2uid, 6000) : false;
    check('foundation bag: aiming at the F1 slab top previews a valid foundation-supported ghost and places G2 on the foundation (base=F1 top, host=F1), consuming one bag',
      !!g2r && !!g2r.pv && g2r.pv.valid && g2r.pv.type === 'sleeping_bag' && g2r.pv.reason === null && g2r.pv.supportType === 'foundation_sq' && g2r.pv.hostId === f1.id && Math.abs(g2r.pv.base - f1.top) < 0.002 && g2r.ghost === true && g2r.ok === true &&
      g2r.invBefore === 3 && g2r.invAfter === 2 && g2r.after === 2 && !!g2 && g2.owner === aId && g2.supportType === 'foundation_sq' && g2.hostId === f1.id && Math.abs(g2.base - f1.top) < 0.002 &&
      g2r.mesh.kids > 0 && g2r.mesh.model === true && g2r.spec.w === 0.95 && g2r.spec.d === 1.9 && g2r.spec.h === 0.26 && bG2ok, g2r);

    // --- G3: a second ground bag near F1 (will be renamed + given + cooldown) ---
    const gscan3 = await ev(A, ({ f1, f2, g1, g2 }) => {
      const I = __island; const out = [];
      for (let r = 6; r <= 16 && out.length < 40; r += 1) for (let a = 0; a < 32; a++) {
        const ang = a * Math.PI / 16;
        const x = Math.round((f1.x + Math.cos(ang) * r) * 4) / 4, z = Math.round((f1.z + Math.sin(ang) * r) * 4) / 4;
        if (Math.abs(x - f2.x) < 3 && Math.abs(z - f2.z) < 3) continue;
        if (Math.abs(x - f1.x) <= 1.8 && Math.abs(z - f1.z) <= 1.8) continue;
        if (g1 && Math.hypot(x - g1.x, z - g1.z) < 4.5) continue;
        const c = I.deployExtras.groundCandidateAt(x, z, Math.atan2(x - f1.x, z - f1.z), 0);
        if (c && c.valid) out.push({ x, z, base: +c.base.toFixed(3), r: +r.toFixed(1), south: z >= f1.z + 4 || x <= f1.x - 4 });
      }
      out.sort((p, q) => (Number(q.south) - Number(p.south)) || p.r - q.r);
      return out;
    }, { f1, f2, g1, g2 });
    const g3c = gscan3[0];
    let g3r = null, g3uid = '';
    if (g3c) {
      g3r = await ev(A, async ({ c, dx, dz, hotbar }) => {
        const I = __island;
        const len = Math.hypot(dx, dz) || 1, ux = dx / len, uz = dz / len;
        const stand = [c.x + ux * 2.5, c.z + uz * 2.5];
        const baseYaw = Math.atan2(ux, uz);
        const cnt = (id) => { let n = 0; for (const s of I.inventory.slots) if (s && s.id === id) n += s.count; return n; };
        I.inventory.selectHotbar(hotbar);
        I.warp(stand[0], stand[1]); I.player.vel.set(0, 0, 0); I.tick(0.001);
        await window.__pb.sleep(300);
        const e = I.camera.position;
        I.setYaw(Math.atan2(-(c.x - e.x), -(c.z - e.z))); I.setPitch(Math.atan2(c.base + 0.03 - e.y, Math.hypot(c.x - e.x, c.z - e.z)));
        await window.__pb.sleep(320); I.deploy.update(0);
        const pv = I.deploy.preview;
        const out = { stand, invBefore: cnt('sleeping_bag'), ghost: I.deploy.ghostVisible,
          pv: pv && { type: pv.type, valid: !!pv.valid, reason: pv.reason || null, x: +pv.x.toFixed(3), z: +pv.z.toFixed(3), base: +pv.base.toFixed(3), supportType: pv.supportType } };
        if (pv && pv.valid && pv.type === 'sleeping_bag') out.ok = I.deploy.place(); else out.ok = false;
        out.invAfter = cnt('sleeping_bag'); out.after = I.bags.all.length;
        const rec = I.deploy.placed.filter((q) => q.type === 'sleeping_bag').slice(-1)[0];
        if (rec && out.ok) { out.rec = window.__pb.bagRec(rec); out.uid = window.__pb.uidOf(rec); }
        return out;
      }, { c: g3c, dx: g3c.x - f1.x, dz: g3c.z - f1.z, hotbar: 2 });
      g3 = g3r && g3r.rec; g3uid = g3r && g3r.uid ? g3r.uid : ''; g3Stand = g3r ? g3r.stand : null;
    }
    check('second near ground bag G3 placed at a distinct clear spot (consumes third bag; still near F1)',
      !!g3r && !!g3r.pv && g3r.pv.valid && g3r.ghost === true && g3r.ok === true && g3r.invBefore === 2 && g3r.invAfter === 1 && g3r.after === 3 && !!g3 && g3.owner === aId && g3.supportType === 'ground' && Math.hypot(g3.x - (g1 ? g1.x : 0), g3.z - (g1 ? g1.z : 0)) >= 4.5, g3r);

    // --- G4: far ground bag (>100 m from F1) ---
    const farc = await ev(A, ({ f1 }) => {
      const I = __island;
      for (let dx = 280; dx <= 900; dx += 12) for (let dz = -80; dz <= 80; dz += 16) {
        const x = Math.round((f1.x + dx) * 2) / 2, z = Math.round((f1.z + dz) * 2) / 2;
        const c = I.deployExtras.groundCandidateAt(x, z, Math.PI / 2, 0);
        if (c && c.valid && Math.hypot(x - f1.x, z - f1.z) > 260) return { x, z, base: +c.base.toFixed(3), dist: +Math.hypot(x - f1.x, z - f1.z).toFixed(1) };
      }
      return null;
    }, { f1 });
    let g4r = null, g4uid = '';
    if (farc) {
      g4r = await ev(A, async ({ c, hotbar }) => {
        const I = __island;
        const stand = [c.x + 2.5, c.z], baseYaw = Math.PI / 2;
        const cnt = (id) => { let n = 0; for (const s of I.inventory.slots) if (s && s.id === id) n += s.count; return n; };
        I.inventory.selectHotbar(hotbar);
        I.warp(stand[0], stand[1]); I.player.vel.set(0, 0, 0); I.tick(0.001);
        await window.__pb.sleep(300);
        const e = I.camera.position;
        I.setYaw(Math.atan2(-(c.x - e.x), -(c.z - e.z))); I.setPitch(Math.atan2(c.base + 0.03 - e.y, Math.hypot(c.x - e.x, c.z - e.z)));
        await window.__pb.sleep(320); I.deploy.update(0);
        const pv = I.deploy.preview;
        const out = { stand, invBefore: cnt('sleeping_bag'), ghost: I.deploy.ghostVisible,
          pv: pv && { type: pv.type, valid: !!pv.valid, reason: pv.reason || null, x: +pv.x.toFixed(3), z: +pv.z.toFixed(3), base: +pv.base.toFixed(3), supportType: pv.supportType } };
        if (pv && pv.valid && pv.type === 'sleeping_bag') out.ok = I.deploy.place(); else out.ok = false;
        out.invAfter = cnt('sleeping_bag'); out.after = I.bags.all.length;
        const rec = I.deploy.placed.filter((q) => q.type === 'sleeping_bag').slice(-1)[0];
        if (rec && out.ok) { out.rec = window.__pb.bagRec(rec); out.uid = window.__pb.uidOf(rec); }
        return out;
      }, { c: farc, hotbar: 2 });
      g4 = g4r && g4r.rec; g4uid = g4r && g4r.uid ? g4r.uid : '';
    }
    check('far ground bag G4 placed >260 m from F1 on valid ground (outside the 100 m cooldown radius); A now owns 4 bags, bag stack empty',
      !!g4r && !!g4r.pv && g4r.pv.valid && g4r.ghost === true && g4r.ok === true && g4r.invBefore === 1 && g4r.invAfter === 0 && g4r.after === 4 && !!g4 && g4.owner === aId && !!farc && farc.dist > 260, { farc, g4r });

    // --- B places its own bag B0 near F1 (ground candidate; excluded from A's death list) ---
    await front(B);
    await ev(B, () => { __island.inventory.setLocked(true); document.getElementById('overlay').style.display = 'none'; });
    await sleep(200);
    const bscan = await ev(B, ({ f1, f2 }) => {
      const I = __island; const out = [];
      for (let r = 6; r <= 16 && out.length < 40; r += 1) for (let a = 0; a < 32; a++) {
        const ang = a * Math.PI / 16;
        const x = Math.round((f1.x + Math.cos(ang) * r) * 4) / 4, z = Math.round((f1.z + Math.sin(ang) * r) * 4) / 4;
        if (Math.abs(x - f2.x) < 3 && Math.abs(z - f2.z) < 3) continue;
        if (Math.abs(x - f1.x) <= 1.8 && Math.abs(z - f1.z) <= 1.8) continue;
        const c = I.deployExtras.groundCandidateAt(x, z, Math.atan2(x - f1.x, z - f1.z), 0);
        if (c && c.valid) out.push({ x, z, base: +c.base.toFixed(3), r: +r.toFixed(1) });
      }
      out.sort((p, q) => p.r - q.r || p.x - q.x || p.z - q.z);
      return out;
    }, { f1, f2 });
    const b0c = bscan[0];
    let b0r = null, b0uid = '';
    if (b0c) {
      b0r = await ev(B, async ({ c, dx, dz, hotbar }) => {
        const I = __island;
        const len = Math.hypot(dx, dz) || 1, ux = dx / len, uz = dz / len;
        const stand = [c.x + ux * 2.5, c.z + uz * 2.5];
        const baseYaw = Math.atan2(ux, uz);
        I.inventory.selectHotbar(hotbar);
        I.warp(stand[0], stand[1]); I.player.vel.set(0, 0, 0); I.tick(0.001);
        await window.__pb.sleep(300);
        const e = I.camera.position;
        I.setYaw(Math.atan2(-(c.x - e.x), -(c.z - e.z))); I.setPitch(Math.atan2(c.base + 0.03 - e.y, Math.hypot(c.x - e.x, c.z - e.z)));
        await window.__pb.sleep(320); I.deploy.update(0);
        const pv = I.deploy.preview;
        const out = { stand, ghost: I.deploy.ghostVisible,
          pv: pv && { type: pv.type, valid: !!pv.valid, reason: pv.reason || null, x: +pv.x.toFixed(3), z: +pv.z.toFixed(3), base: +pv.base.toFixed(3), supportType: pv.supportType } };
        if (pv && pv.valid && pv.type === 'sleeping_bag') out.ok = I.deploy.place(); else out.ok = false;
        out.after = I.bags.all.length;
        const rec = I.deploy.placed.filter((q) => q.type === 'sleeping_bag').slice(-1)[0];
        if (rec && out.ok) { out.rec = window.__pb.bagRec(rec); out.uid = window.__pb.uidOf(rec); }
        return out;
      }, { c: b0c, dx: b0c.x - f1.x, dz: b0c.z - f1.z, hotbar: 2 });
      b0 = b0r && b0r.rec; b0uid = b0r && b0r.uid ? b0r.uid : ''; b0Stand = b0r ? b0r.stand : null;
    }
    const aSeesB0 = b0uid ? await waitFor(A.page, (uid) => __island.bags.all.some((b) => __pb.uidOf(b) === uid), b0uid, 6000) : false;
    check("B places its own ground bag B0; A sees it replicated (owner B, separate from A's 4 bags)",
      !!b0r && !!b0r.pv && b0r.pv.valid && b0r.ghost === true && b0r.ok === true && !!b0 && b0.owner === bId && b0.name === 'Sleeping Bag' && aSeesB0 && b0uid !== g1uid && b0uid !== g2uid && b0uid !== g3uid && b0uid !== g4uid, b0r);
    await front(A);

    // --- rename G2/G3/G4 and B0 through the real dialog API (which opens the dialog + submits) ---
    async function apiRename(p, uid, name) {
      const sent = await ev(p, ({ uid, name }) => { try { return __island.bags.rename(name, uid); } catch (e) { return false; } }, { uid, name });
      const closed = await waitFor(p.page, () => __island.bags.dialogOpen === false, null, 4000);
      return !!(sent && closed);
    }
    const rn2 = g2uid ? await apiRename(A, g2uid, 'Base Cot') : false;
    const rn3 = g3uid ? await apiRename(A, g3uid, 'Trail Roll') : false;
    const rn4 = g4uid ? await apiRename(A, g4uid, 'Far Ridge') : false;
    await front(B);
    const rnB = b0uid ? await apiRename(B, b0uid, 'Bob Base') : false;
    await front(A);
    const namesOk = (g2uid && g3uid && g4uid && b0uid) ? await waitFor(A.page, ({ g2uid, g3uid, g4uid, b0uid }) => {
      const I = __island; const get = (uid) => I.bags.all.find((b) => __pb.uidOf(b) === uid);
      return !!get(g2uid) && get(g2uid).name === 'Base Cot' && !!get(g3uid) && get(g3uid).name === 'Trail Roll' && !!get(g4uid) && get(g4uid).name === 'Far Ridge' && !!get(b0uid) && get(b0uid).name === 'Bob Base';
    }, { g2uid, g3uid, g4uid, b0uid }, 5000) : false;
    const bNamesOk = (g2uid && g3uid && g4uid && b0uid) ? await ev(B, ({ g2uid, g3uid, g4uid, b0uid }) => {
      const I = __island; const get = (uid) => I.bags.all.find((b) => __pb.uidOf(b) === uid);
      return { g2: get(g2uid) && get(g2uid).name, g3: get(g3uid) && get(g3uid).name, g4: get(g4uid) && get(g4uid).name, b: get(b0uid) && get(b0uid).name, all: I.bags.all.map((b) => ({ uid: __pb.uidOf(b), name: b.name, owner: b.netOwner || b.owner })) };
    }, { g2uid, g3uid, g4uid, b0uid }) : null;
    check("dialog/API renames broadcast to both players: G2 'Base Cot', G3 'Trail Roll', G4 'Far Ridge', B0 'Bob Base' (name-only updates, IDs/owners retained)",
      rn2 && rn3 && rn4 && rnB && namesOk && !!bNamesOk && bNamesOk.g2 === 'Base Cot' && bNamesOk.g3 === 'Trail Roll' && bNamesOk.g4 === 'Far Ridge' && bNamesOk.b === 'Bob Base' &&
      bNamesOk.all.length === 5 && bNamesOk.all.filter((x) => x.owner === aId).length === 4 && bNamesOk.all.filter((x) => x.owner === bId).length === 1, { rn2, rn3, rn4, rnB, namesOk, bNamesOk });

    // ======================= 3. bag hold-E radial (G1 ownership) ===============
    await front(A);
    await ev(A, () => { __island.inventory.setLocked(true); document.getElementById('overlay').style.display = 'none'; });
    await sleep(200);
    const g1Aim = g1uid ? await ev(A, ({ uid, stand }) => window.__pb.aimUid(uid, stand[0], stand[1], 'bag', 0.12, 'under'), { uid: g1uid, stand: g1Stand }) : { ok: false };
    const g1Under = g1uid ? await ev(A, () => { const b = __island.bags.underCrosshair(); return b ? { uid: b.uid, name: b.name, owner: b.owner, x: b.x, z: b.z } : null; }) : null;
    check('A aims at its own ground bag G1: deployExtras.underCrosshair().bag and bags.underCrosshair() return G1 within hold-E reach',
      !!g1Aim.ok && !!g1Under && g1Under.uid === g1uid && g1Under.name === 'Sleeping Bag' && g1Under.owner === aId, { g1Aim, g1Under });

    await front(A);
    await A.page.keyboard.down('KeyE');
    await sleep(520);
    const radialOpen1 = await waitFor(A.page, () => __island.bags.radialOpen === true, null, 1500);
    const radBag = await ev(A, () => window.__pb.radialInfo('bag'));
    const wedgeRects = radBag.rects || [];
    check('real ~0.45 s E hold on own bag opens #radial with EXACTLY 2 .wedge.action options labelled Rename / Give to Other Player; labels are visible; hub shows the bag name',
      radialOpen1 && radBag.open && radBag.count === 2 && radBag.labels.join('|') === 'Rename|Give to Other Player' &&
      radBag.labelsVisible.every(Boolean) && radBag.hubNm === 'Sleeping Bag' && radBag.hubIcon === true && radBag.hubDs === 'Owned by you' &&
      radBag.actionKeys.join('|') === 'rename|give' && wedgeRects.length === 2 && wedgeRects[0].y < wedgeRects[1].y, radBag);
    check('bag radial reuses the shared wheel: roles/aria on wedges, #radial display flex, body.radial-open, 760 px cream ring, 400 px glass hub, red glyph colours (task37 reference)',
      radBag.roles.every((r) => r === 'menuitem') && radBag.ariaLabels[0] === 'Rename sleeping bag' && radBag.ariaLabels[1] === 'Give sleeping bag to another player' &&
      radBag.ariaDisabled.join('|') === 'false|false' && radBag.radialDisplay === 'flex' && radBag.fxDisplay === 'block' && radBag.cursorDisplay === 'block' && radBag.bodyRadialOpen === true &&
      !!radBag.ring && radBag.ring.width === '760px' && radBag.ring.height === '760px' && radBag.ring.radius === '50%' && /radial-gradient/.test(radBag.ring.bg) && /247, 240, 227/.test(radBag.ring.bg) &&
      !!radBag.hub && radBag.hub.width === '400px' && radBag.hub.height === '400px' && radBag.hub.bg === 'rgba(20, 27, 35, 0.78)' &&
      radBag.hubIconColor === 'rgb(226, 87, 75)' && radBag.hubIconWidth === '144px' && radBag.wedgeIconColor === 'rgb(201, 64, 58)' && radBag.wedgeIconWidth === '72px', radBag);
    note('bag radial selected-plate styles before hover', { selected: radBag.selected, unselPlateDisplay: radBag.unselPlateDisplay, unselPlateBg: radBag.unselPlateBg });

    // hover wedge 0 → hi class + desc + plate, then real Escape cancels without action.
    await ev(A, () => { __island.bags.hoverWedge(0); });
    await sleep(120);
    const radBagHi = await ev(A, () => window.__pb.radialInfo('bag'));
    await A.page.keyboard.press('Escape');
    await sleep(220);
    await A.page.keyboard.up('KeyE');
    await sleep(220);
    const afterEsc = await ev(A, () => ({ radialOpen: __island.bags.radialOpen, dialogOpen: __island.bags.dialogOpen, hi: __island.bags.radialHi, owned: __island.bags.owned.map((b) => __pb.uidOf(b)), names: __island.bags.all.map((b) => b.name), radialChildren: document.querySelectorAll('#radial .wedge.action').length }));
    check('hoverWedge(0) highlights Rename (hi=0, .hi class + description) and real Escape cancels the radial with no action (no dialog, bag unchanged, still owned)',
      radBagHi.hi === 0 && radBagHi.hiClass[0] === true && radBagHi.selected && radBagHi.selected.idx === '0' && radBagHi.hubDs === 'Choose a new name for this bag' && radBagHi.selected.label === 'Rename' &&
      afterEsc.radialOpen === false && afterEsc.dialogOpen === false && afterEsc.names.includes('Sleeping Bag') && afterEsc.owned.length === 4 && afterEsc.radialChildren === 0, { radBagHi: { hi: radBagHi.hi, hiClass: radBagHi.hiClass, hubDs: radBagHi.hubDs, selected: radBagHi.selected }, afterEsc });

    // blur cancels too
    await A.page.keyboard.down('KeyE');
    await sleep(520);
    const openedForBlur = await waitFor(A.page, () => __island.bags.radialOpen === true, null, 1500);
    await ev(A, () => { window.dispatchEvent(new Event('blur')); });
    await sleep(220);
    await A.page.keyboard.up('KeyE');
    await sleep(200);
    const afterBlur = await ev(A, () => ({ radialOpen: __island.bags.radialOpen, dialogOpen: __island.bags.dialogOpen, radialChildren: document.querySelectorAll('#radial .wedge.action').length, held: __island.deployExtras.bagHold }));
    check('window blur while the bag radial is open cancels it without applying a choice (no wedge action, dialog stays closed)',
      openedForBlur && afterBlur.radialOpen === false && afterBlur.dialogOpen === false && afterBlur.radialChildren === 0 && afterBlur.held === null, { openedForBlur, afterBlur });
    // The blur handler also drops the soft pointer lock; real players click the
    // view to recapture it. Re-establish pointer control before the next hold.
    await front(A);
    await ev(A, () => { __island.inventory.setLocked(true); });
    await sleep(180);

    // Reopen → release over wedge 0 → Rename dialog
    await A.page.keyboard.down('KeyE');
    await sleep(520);
    const openedForRename = await waitFor(A.page, () => __island.bags.radialOpen === true, null, 1500);
    const hovR = await ev(A, () => __island.bags.hoverWedge(0));
    await A.page.keyboard.up('KeyE');
    await sleep(350);
    const renameOpen = await ev(A, () => {
      const I = __island, el = document.getElementById('bag-dialog'), inp = document.getElementById('bag-name-input');
      return { dialogOpen: I.bags.dialogOpen, mode: I.bags.dialogMode, rec: I.bags.dialogRec && { uid: I.bags.dialogRec.uid, name: I.bags.dialogRec.name },
        domOpen: el.classList.contains('open'), ariaHidden: el.getAttribute('aria-hidden'), role: el.getAttribute('role'), title: document.getElementById('bag-dialog-title').textContent,
        prompt: document.getElementById('bag-dialog-prompt').textContent, input: inp.value, inputHidden: inp.hidden, inputDisabled: inp.disabled, active: document.activeElement && document.activeElement.id,
        notice: document.getElementById('bag-dialog-notice').textContent, confirmText: document.getElementById('bag-dialog-confirm').textContent, giveHidden: document.getElementById('bag-give-list').hidden, radialOpen: I.bags.radialOpen };
    });
    check('real E release over the highlighted Rename wedge opens the rename dialog (#bag-dialog.open, mode rename, input prefilled/selected, ARIA dialog) with no radial left open',
      openedForRename && hovR === true && renameOpen.dialogOpen === true && renameOpen.mode === 'rename' && !!renameOpen.rec && renameOpen.rec.uid === g1uid && renameOpen.rec.name === 'Sleeping Bag' &&
      renameOpen.domOpen === true && renameOpen.ariaHidden === 'false' && renameOpen.role === 'dialog' && renameOpen.title === 'RENAME SLEEPING BAG' && /Enter a new name/.test(renameOpen.prompt) &&
      renameOpen.input === 'Sleeping Bag' && renameOpen.inputHidden === false && renameOpen.inputDisabled === false && renameOpen.active === 'bag-name-input' &&
      renameOpen.notice === '' && renameOpen.confirmText === 'APPLY' && renameOpen.giveHidden === true && renameOpen.radialOpen === false, { openedForRename, hovR, renameOpen });

    // Real typing + screenshot → empty validation → too-long validation → valid rename via Enter.
    await front(A);
    await A.page.evaluate(() => { const el = document.getElementById('bag-name-input'); el.focus(); el.select(); });
    await A.page.keyboard.type('Cozy Near');
    await sleep(160);
    const typed = await ev(A, () => ({ value: document.getElementById('bag-name-input').value, active: document.activeElement && document.activeElement.id }));
    await shot(A.page, 'base_game_bag_rename_dialog.png');
    // empty validation: select all + Backspace + Enter
    await A.page.evaluate(() => { const el = document.getElementById('bag-name-input'); el.focus(); el.select(); });
    await A.page.keyboard.press('Backspace');
    await sleep(100);
    await A.page.keyboard.press('Enter');
    await sleep(280);
    const emptyVal = await ev(A, (uid) => ({ dialogOpen: __island.bags.dialogOpen, notice: document.getElementById('bag-dialog-notice').textContent, input: document.getElementById('bag-name-input').value, nameG1: (__island.bags.all.find((b) => __pb.uidOf(b) === uid) || {}).name || null, all: __island.bags.all.map((b) => b.name), lastReject: __island.bags.lastReject, pending: __island.bags.dialogPending }), g1uid);
    // too-long validation: setDialogInput bypasses maxlength, then real Enter
    await ev(A, () => { __island.bags.setDialogInput('x'.repeat(30)); });
    await A.page.keyboard.press('Enter');
    await sleep(280);
    const longVal = await ev(A, () => ({ dialogOpen: __island.bags.dialogOpen, notice: document.getElementById('bag-dialog-notice').textContent, input: document.getElementById('bag-name-input').value, pending: __island.bags.dialogPending }));
    check('rename dialog rejects an empty input: #bag-dialog-notice says it cannot be empty, dialog stays open, name unchanged, no bag:rejected recorded',
      emptyVal.dialogOpen === true && emptyVal.notice === 'Sleeping bag name cannot be empty.' && emptyVal.input === '' && emptyVal.lastReject === null && emptyVal.pending === false && emptyVal.nameG1 === 'Sleeping Bag' && emptyVal.all.filter((n) => n === 'Sleeping Bag').length === 1, { emptyVal, typed });
    check('rename dialog rejects an over-long name (>24 chars): #bag-dialog-notice says 24 characters or fewer, dialog stays open, name unchanged',
      longVal.dialogOpen === true && longVal.notice === 'Sleeping bag name must be 24 characters or fewer.' && longVal.input.length === 30 && longVal.pending === false, longVal);

    // Valid rename typed for real, confirmed with Enter.
    await A.page.evaluate(() => { const el = document.getElementById('bag-name-input'); el.focus(); el.select(); });
    await A.page.keyboard.type('Cozy Near');
    await sleep(120);
    await A.page.keyboard.press('Enter');
    const g1RenamedA = await waitFor(A.page, (uid) => { const b = __island.bags.all.find((x) => __pb.uidOf(x) === uid); return !!b && b.name === 'Cozy Near' && __island.bags.dialogOpen === false; }, g1uid, 5000);
    const g1RenamedB = await waitFor(B.page, (uid) => { const b = __island.bags.all.find((x) => __pb.uidOf(x) === uid); return !!b && b.name === 'Cozy Near'; }, g1uid, 5000);
    await sleep(200);
    const renameDone = await ev(A, (uid) => {
      const I = __island, el = document.getElementById('bag-dialog');
      const b = I.bags.all.find((x) => __pb.uidOf(x) === uid);
      return { dialogOpen: I.bags.dialogOpen, domOpen: el.classList.contains('open'), ariaHidden: el.getAttribute('aria-hidden'), notice: document.getElementById('bag-dialog-notice').textContent,
        name: b ? b.name : null, owner: b ? b.owner : null, allNames: I.bags.all.map((x) => x.name), input: document.getElementById('bag-name-input').value };
    }, g1uid);
    const bRenameSeen = await ev(B, (uid) => { const b = __island.bags.all.find((x) => __pb.uidOf(x) === uid); return b ? { name: b.name, owner: b.netOwner || b.owner } : null; }, g1uid);
    check("typing 'Cozy Near' into the real input and pressing Enter submits bag:rename: dialog closes, bag:update applies the new name on A and B, owner unchanged",
      g1RenamedA && g1RenamedB && renameDone.dialogOpen === false && renameDone.domOpen === false && renameDone.ariaHidden === 'true' && renameDone.name === 'Cozy Near' && renameDone.owner === aId &&
      renameDone.notice === '' && renameDone.input === '' && renameDone.allNames.includes('Cozy Near') && !!bRenameSeen && bRenameSeen.name === 'Cozy Near' && bRenameSeen.owner === aId, { g1RenamedA, g1RenamedB, renameDone, bRenameSeen });

    // Server-side rename validation (raw ops so they reach the room even though the dialog pre-validates).
    await rawOp(A, 'bag:rename', { uid: g1uid, name: 'x'.repeat(30) });
    await sleep(350);
    const srvLong = await ev(A, () => ({ lastReject: __island.bags.lastReject, name: __island.bags.all.find((b) => b.name === 'Cozy Near') ? 'Cozy Near' : null, chat: __island.multiplayer.chat.messages.slice(-3).map((m) => m.text) }));
    await rawOp(A, 'bag:rename', { uid: g1uid, name: '   ' });
    await sleep(350);
    const srvEmpty = await ev(A, () => ({ lastReject: __island.bags.lastReject, names: __island.bags.all.map((b) => b.name), chat: __island.multiplayer.chat.messages.slice(-3).map((m) => m.text) }));
    check('server rejects over-long and blank bag names too (raw bag:rename -> bag:rejected too_long/empty with private chat, name stays Cozy Near)',
      srvLong.lastReject && srvLong.lastReject.reason === 'too_long' && srvLong.lastReject.op === 'bag:rename' && srvLong.name === 'Cozy Near' && srvLong.chat.some((t) => /24 characters or fewer/.test(t)) &&
      srvEmpty.lastReject && srvEmpty.lastReject.reason === 'empty' && srvEmpty.names.includes('Cozy Near') && srvEmpty.chat.some((t) => /cannot be empty/.test(t)), { srvLong, srvEmpty });

    // ======================= 4. non-owner B refusals ==========================
    await front(B);
    await ev(B, () => { __island.inventory.setLocked(true); document.getElementById('overlay').style.display = 'none'; });
    await sleep(150);
    const g2Stand = g2 ? [g2.x, f1.z + 2.4] : null;
    const bAimG2 = g2uid ? await ev(B, ({ uid, stand }) => window.__pb.aimUid(uid, stand[0], stand[1], 'bag', 0.12, 'under'), { uid: g2uid, stand: g2Stand }) : { ok: false };
    const bChatBefore = await ev(B, () => __island.multiplayer.chat.messages.length);
    await B.page.keyboard.down('KeyE');
    await sleep(540);
    const bRadialState = await ev(B, () => ({ open: __island.bags.radialOpen, children: document.querySelectorAll('#radial .wedge.action').length, held: __island.deployExtras.bagHold, dialogOpen: __island.bags.dialogOpen, chat: __island.multiplayer.chat.messages.slice(-3).map((m) => ({ text: m.text, system: !!m.system, from: m.from })) }));
    await B.page.keyboard.up('KeyE');
    await sleep(200);
    const bAfterE = await ev(B, () => ({ open: __island.bags.radialOpen, dialogOpen: __island.bags.dialogOpen, chat: __island.multiplayer.chat.messages.slice(-2).map((m) => m.text) }));
    check("non-owner B holds E on A's bag G2: no radial opens, no dialog, private chat notice 'You do not own this sleeping bag.' is shown",
      bAimG2.ok && bRadialState.open === false && bRadialState.children === 0 && bRadialState.held === null && bAfterE.open === false && bAfterE.dialogOpen === false &&
      bAfterE.chat.some((t) => t === 'You do not own this sleeping bag.'), { bAimG2, bRadialState, bAfterE });
    const bApiRename = await ev(B, (uid) => { let r = null; try { r = __island.bags.openRenameDialog(uid); } catch (e) { r = 'err:' + e.message; } return { ret: r, dialogOpen: __island.bags.dialogOpen, chat: __island.multiplayer.chat.messages.slice(-2).map((m) => m.text) }; }, g2uid);
    await rawOp(B, 'bag:rename', { uid: g2uid, name: 'Hijack' });
    await sleep(320);
    const bSrvRename = await ev(B, () => ({ lastReject: __island.bags.lastReject, chat: __island.multiplayer.chat.messages.slice(-2).map((m) => m.text) }));
    await rawOp(B, 'bag:give', { uid: g2uid, to: bId });
    await sleep(320);
    const bSrvGive = await ev(B, () => ({ lastReject: __island.bags.lastReject, chat: __island.multiplayer.chat.messages.slice(-2).map((m) => m.text) }));
    const aAfterB = await ev(A, ({ g2uid, g3uid }) => { const get = (u) => __island.bags.all.find((b) => __pb.uidOf(b) === u); return { g2: get(g2uid) && { name: get(g2uid).name, owner: get(g2uid).netOwner || get(g2uid).owner }, g3: get(g3uid) && { name: get(g3uid).name, owner: get(g3uid).netOwner || get(g3uid).owner }, owned: __island.bags.owned.length }; }, { g2uid, g3uid });
    check("non-owner B cannot rename/give A's bag through the UI API or raw ops: openRenameDialog refused, bag:rename/bag:give rejected not_owner, private messages, A's records unchanged",
      bApiRename.ret === false && bApiRename.dialogOpen === false && bApiRename.chat.includes('You do not own this sleeping bag.') &&
      bSrvRename.lastReject && bSrvRename.lastReject.reason === 'not_owner' && bSrvRename.chat.some((t) => /only rename your own sleeping bag/.test(t)) &&
      bSrvGive.lastReject && bSrvGive.lastReject.reason === 'not_owner' && bSrvGive.chat.some((t) => /no longer own that sleeping bag/.test(t)) &&
      aAfterB.g2 && aAfterB.g2.name === 'Base Cot' && aAfterB.g2.owner === aId && aAfterB.g3 && aAfterB.g3.name === 'Trail Roll' && aAfterB.g3.owner === aId && aAfterB.owned === 4,
      { bApiRename, bSrvRename, bSrvGive, aAfterB });

    // ======================= 5. first death: full bag list, bag respawn ======
    await front(A);
    const tKill1 = Date.now();
    await ev(A, () => { __island.damagePlayer(999, 'probe'); });
    const death1Ready = await waitFor(A.page, () => { const I = __island; return I.vitals.dead === true && document.querySelectorAll('#death-bags .death-bag').length === 4 && I.deathUI.bags.length === 4; }, null, 6000);
    await sleep(450);
    const readDeath = () => ev(A, () => {
      const I = __island, btn = document.getElementById('respawn-btn'), list = document.getElementById('death-bags');
      const btns = [...list.querySelectorAll('.death-bag')];
      const ls = getComputedStyle(list), bs = getComputedStyle(btn);
      return {
        open: document.getElementById('death-screen').classList.contains('open'), ariaHidden: document.getElementById('death-screen').getAttribute('aria-hidden'),
        count: btns.length, items: btns.map((b) => ({ uid: b.dataset.uid, name: (b.querySelector('.bag-name') || {}).textContent || '', state: (b.querySelector('.bag-state') || {}).textContent || '', disabled: !!b.disabled, ariaDisabled: b.getAttribute('aria-disabled'), onCooldown: b.classList.contains('on-cooldown'), rect: (() => { const r = b.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; })() })),
        listStyle: { display: ls.display, flexDirection: ls.flexDirection, overflowX: ls.overflowX }, btn: { text: btn.textContent.replace(/\s+/g, ' ').trim(), disabled: !!btn.disabled, display: bs.display, visibility: bs.visibility },
        bags: I.deathUI.bags.map((b) => ({ uid: b.uid, name: b.name, cooldownUntil: b.cooldownUntil, available: b.available, remainingMs: Math.round(b.remainingMs) })),
        notice: I.deathUI.notice,
      };
    });
    const d1 = await readDeath();
    const d1Ok = death1Ready && d1.open && d1.ariaHidden === 'false' && d1.count === 4 && d1.bags.length === 4 &&
      d1.items.length === 4 && d1.items.map((x) => x.uid).join('|') === [g1uid, g2uid, g3uid, g4uid].join('|') &&
      d1.items.map((x) => x.name).join('|') === 'Cozy Near|Base Cot|Trail Roll|Far Ridge' &&
      d1.items.every((x) => x.state === 'Available' && x.disabled === false && x.ariaDisabled === 'false' && x.onCooldown === false) &&
      d1.bags.every((b) => b.available === true && b.cooldownUntil === 0) &&
      d1.items.every((x) => !(x.uid === b0uid)) &&
      d1.listStyle.display === 'flex' && d1.listStyle.flexDirection === 'row' && d1.items.every((x) => x.rect.y === d1.items[0].rect.y) && d1.items[1].rect.x > d1.items[0].rect.x &&
      d1.btn.disabled === false && /RANDOM BEACH/.test(d1.btn.text) && d1.btn.display !== 'none' && d1.btn.visibility !== 'hidden';
    check("first death: #death-bags shows exactly A's 4 owned bags (not B's) in a horizontal row with names and 'Available'; #respawn-btn is enabled and says RANDOM BEACH",
      d1Ok, d1);

    // Real click on the first bag button (G1) → bag respawn.
    await sleep(200);
    const firstBagRect = await ev(A, () => { const b = document.querySelector('#death-bags .death-bag'); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, uid: b.dataset.uid, name: b.querySelector('.bag-name').textContent }; });
    await A.page.mouse.click(firstBagRect.x, firstBagRect.y);
    const respawned1 = await waitFor(A.page, () => __island.vitals.alive === true && __island.vitals.dead === false, null, 6000);
    if (respawned1) await sleep(850);
    await front(A);
    const afterR1 = await ev(A, ({ g1, g2, g3, g4, uid }) => {
      const I = __island, p = I.player.pos, vit = I.vitals;
      const inv = I.inventory.slots.map((s, i) => s ? { i, id: s.id, count: s.count } : null).filter(Boolean);
      const dist = g1 ? Math.hypot(p.x - g1.x, p.z - g1.z) : null;
      return { alive: vit.alive, dead: vit.dead, health: vit.health, hunger: vit.hunger, water: vit.water, pos: [+p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2)], dist: dist == null ? null : +dist.toFixed(2), g1base: g1 ? +g1.base.toFixed(2) : null,
        inv, vm: I.vm, selected: I.inventory.selected, deathOpen: document.getElementById('death-screen').classList.contains('open'),
        bags: I.deathUI.bags.map((b) => ({ uid: b.uid, name: b.name, cooldownUntil: b.cooldownUntil, available: b.available })), recs: I.bags.owned.map((b) => ({ uid: __pb.uidOf(b), name: b.name, cooldownUntil: b.cooldownUntil })) };
    }, { g1, g2, g3, g4, uid: firstBagRect.uid });
    const sameCool = afterR1.bags.length === 4 && afterR1.bags.find((b) => b.uid === g1uid) && afterR1.bags.find((b) => b.uid === g2uid) && afterR1.bags.find((b) => b.uid === g3uid) &&
      afterR1.bags.find((b) => b.uid === g1uid).cooldownUntil === afterR1.bags.find((b) => b.uid === g2uid).cooldownUntil &&
      afterR1.bags.find((b) => b.uid === g1uid).cooldownUntil === afterR1.bags.find((b) => b.uid === g3uid).cooldownUntil;
    const usedCool = afterR1.bags.find((b) => b.uid === g1uid) ? afterR1.bags.find((b) => b.uid === g1uid).cooldownUntil : 0;
    const farBag = afterR1.bags.find((b) => b.uid === g4uid);
    check('clicking the first death-list bag button respawns A via player:respawned at G1 (within 2 m, y on the bag base), full vitals, fresh starter kit (Rock+Torch only, Rock held), death screen closed',
      respawned1 && firstBagRect.uid === g1uid && firstBagRect.name === 'Cozy Near' && afterR1.alive === true && afterR1.dead === false &&
      afterR1.health === 100 && afterR1.hunger >= 99.5 && afterR1.water >= 99.5 && afterR1.dist !== null && afterR1.dist <= 2 && Math.abs(afterR1.pos[1] - afterR1.g1base) <= 0.35 &&
      afterR1.inv.length === 2 && afterR1.inv[0].i === 24 && afterR1.inv[0].id === 'rock' && afterR1.inv[1].i === 25 && afterR1.inv[1].id === 'torch' && afterR1.vm === 'rock' && afterR1.selected === 0 && afterR1.deathOpen === false,
      { firstBagRect, respawned1, afterR1 });
    check('bag respawn starts a 5-minute cooldown on the used bag and propagates it to same-owner bags within 100 m (G1/G2/G3 identical ~now+300000); far G4 stays available with cooldown 0',
      sameCool && usedCool >= tKill1 + 295000 && usedCool <= Date.now() + 305000 && farBag && farBag.available === true && farBag.cooldownUntil === 0 &&
      afterR1.bags.find((b) => b.uid === g1uid).available === false && afterR1.bags.find((b) => b.uid === g2uid).available === false &&
      afterR1.recs.find((b) => b.uid === g1uid).cooldownUntil === usedCool && afterR1.recs.find((b) => b.uid === g2uid).cooldownUntil === usedCool && afterR1.recs.find((b) => b.uid === g3uid).cooldownUntil === usedCool,
      { tKill1, now: Date.now(), usedCool, bags: afterR1.bags, recs: afterR1.recs });

    // ======================= 6. give on-cooldown G3 to B ======================
    await front(A);
    await ev(A, () => { __island.inventory.setLocked(true); document.getElementById('overlay').style.display = 'none'; });
    await sleep(220);
    const g3coolBefore = await ev(A, (uid) => { const b = __island.bags.all.find((x) => __pb.uidOf(x) === uid); return b ? { cooldownUntil: b.cooldownUntil, name: b.name, owner: b.netOwner || b.owner } : null; }, g3uid);
    const g3Aim = g3uid ? await ev(A, ({ uid, stand }) => window.__pb.aimUid(uid, stand[0], stand[1], 'bag', 0.12, 'under'), { uid: g3uid, stand: g3Stand }) : { ok: false };
    await front(A);
    await A.page.keyboard.down('KeyE');
    await sleep(520);
    const radG3Open = await waitFor(A.page, () => __island.bags.radialOpen === true, null, 1500);
    const radG3 = await ev(A, () => window.__pb.radialInfo('bag'));
    await ev(A, () => { __island.bags.hoverWedge(1); });
    await sleep(160);
    const radG3Hi = await ev(A, () => window.__pb.radialInfo('bag'));
    await shot(A.page, 'base_game_bag_radial.png');
    check("bag radial for 'Trail Roll' (on cooldown): opens with 2 wedges, hub name shows the bag's current custom name, hoverWedge(1) highlights 'Give to Other Player'",
      !!g3Aim.ok && radG3Open && radG3.open && radG3.count === 2 && radG3.labels.join('|') === 'Rename|Give to Other Player' && radG3.hubNm === 'Trail Roll' && radG3.radialRec && radG3.radialRec.uid === g3uid &&
      radG3Hi.hi === 1 && radG3Hi.hiClass[1] === true && radG3Hi.selected && radG3Hi.selected.idx === '1' && radG3Hi.selected.actionKey === 'give' && radG3Hi.selected.label === 'Give to Other Player' && radG3Hi.hubDs === 'Transfer ownership to another player',
      { g3Aim, radG3, radG3Hi: { hi: radG3Hi.hi, hiClass: radG3Hi.hiClass, selected: radG3Hi.selected, hubDs: radG3Hi.hubDs } });
    await A.page.keyboard.up('KeyE');
    await sleep(350);
    const giveOpen = await ev(A, () => {
      const I = __island, el = document.getElementById('bag-dialog'), list = document.getElementById('bag-give-list'), inp = document.getElementById('bag-name-input');
      const rows = [...list.querySelectorAll('.bag-give-player')];
      return { dialogOpen: I.bags.dialogOpen, mode: I.bags.dialogMode, domOpen: el.classList.contains('open'), ariaHidden: el.getAttribute('aria-hidden'), title: document.getElementById('bag-dialog-title').textContent,
        prompt: document.getElementById('bag-dialog-prompt').textContent, inputHidden: inp.hidden, inputDisabled: inp.disabled, listHidden: list.hidden, listRole: list.getAttribute('role'), listLabel: list.getAttribute('aria-label'),
        rows: rows.map((b) => ({ playerId: b.dataset.playerId, name: (b.querySelector('.give-name') || {}).textContent || '', id: (b.querySelector('.give-id') || {}).textContent || '', text: b.textContent, disabled: !!b.disabled, role: b.getAttribute('role') })),
        confirmHidden: document.getElementById('bag-dialog-confirm').hidden, notice: document.getElementById('bag-dialog-notice').textContent };
    });
    await shot(A.page, 'base_game_bag_give_list.png');
    const rows = giveOpen.rows || [];
    check("choosing 'Give to Other Player' opens the give dialog listing only B (name Bob + stable id, not self, no bots); the name input is hidden and #bag-give-list is visible",
      giveOpen.dialogOpen === true && giveOpen.mode === 'give' && giveOpen.domOpen === true && giveOpen.ariaHidden === 'false' && giveOpen.title === 'GIVE SLEEPING BAG' && /Choose a player to give "Trail Roll" to/.test(giveOpen.prompt) &&
      giveOpen.inputHidden === true && giveOpen.listHidden === false && giveOpen.listRole === 'list' && giveOpen.listLabel === 'Players on the server' &&
      rows.length === 1 && rows[0].playerId === bId && rows[0].name === 'Bob' && rows[0].id === bId && rows[0].role === 'listitem' &&
      !rows.some((r) => r.playerId === aId) && giveOpen.confirmHidden === true, giveOpen);

    // Real mouse click on B's give-list button → transfer.
    if (rows.length === 1) {
      const r = await ev(A, () => { const b = document.querySelector('#bag-give-list .bag-give-player'); const q = b.getBoundingClientRect(); return { x: q.left + q.width / 2, y: q.top + q.height / 2 }; });
      await A.page.mouse.click(r.x, r.y);
    }
    const gaveA = await waitFor(A.page, ({ uid, bId }) => { const b = __island.bags.all.find((x) => __pb.uidOf(x) === uid); return !!b && (b.netOwner || b.owner) === bId && !__island.bags.owned.some((x) => __pb.uidOf(x) === uid); }, { uid: g3uid, bId }, 6000);
    const gaveB = await waitFor(B.page, (uid) => __island.bags.owned.some((x) => __pb.uidOf(x) === uid), g3uid, 6000);
    await sleep(500);
    const giveAfter = await ev(A, ({ uid, bId, g1uid, g2uid, g4uid }) => {
      const I = __island, b = I.bags.all.find((x) => __pb.uidOf(x) === uid);
      return { owned: I.bags.owned.map((x) => __pb.uidOf(x)), all: I.bags.all.map((x) => ({ uid: __pb.uidOf(x), owner: x.netOwner || x.owner, name: x.name, cooldownUntil: x.cooldownUntil })), rec: __pb.bagRec(b),
        dialogOpen: I.bags.dialogOpen, domOpen: document.getElementById('bag-dialog').classList.contains('open'), chat: I.multiplayer.chat.messages.slice(-4).map((m) => m.text), bId };
    }, { uid: g3uid, bId, g1uid, g2uid, g4uid });
    const bGiveAfter = await ev(B, ({ uid }) => { const I = __island, b = I.bags.all.find((x) => __pb.uidOf(x) === uid); return { owned: I.bags.owned.map((x) => __pb.uidOf(x)), rec: __pb.bagRec(b), chat: I.multiplayer.chat.messages.slice(-4).map((m) => m.text), allCount: I.bags.all.length }; }, { uid: g3uid });
    check("clicking B in the give list transfers G3 by stable id: A's owned list loses it (3 left), B's gains it; both pages show the same record owner=Bob/name 'Trail Roll'/cooldown preserved; dialog closes; giver+recipient get private notices",
      gaveA && gaveB && giveAfter.dialogOpen === false && giveAfter.domOpen === false &&
      giveAfter.owned.length === 3 && !giveAfter.owned.includes(g3uid) && giveAfter.owned.includes(g1uid) && giveAfter.owned.includes(g2uid) && giveAfter.owned.includes(g4uid) &&
      !!giveAfter.rec && giveAfter.rec.owner === bId && giveAfter.rec.name === 'Trail Roll' && giveAfter.rec.cooldownUntil === g3coolBefore.cooldownUntil && giveAfter.rec.cooldownUntil > Date.now() &&
      bGiveAfter.owned.length === 2 && bGiveAfter.owned.includes(g3uid) && bGiveAfter.owned.includes(b0uid) && !!bGiveAfter.rec && bGiveAfter.rec.owner === bId && bGiveAfter.rec.name === 'Trail Roll' && bGiveAfter.rec.cooldownUntil === g3coolBefore.cooldownUntil &&
      giveAfter.all.some((x) => x.uid === g3uid && x.owner === bId) && bGiveAfter.allCount === 5 &&
      giveAfter.chat.some((t) => t.includes('Gave "Trail Roll" to Bob (' + bId + ')')) && bGiveAfter.chat.some((t) => t.includes('Alice gave you the sleeping bag "Trail Roll"')),
      { g3coolBefore, gaveA, gaveB, giveAfter, bGiveAfter });

    // ======================= 7. B's death list shows given bag + cooldown =====
    await front(B);
    await ev(B, () => { __island.damagePlayer(999, 'probe'); });
    const deathBReady = await waitFor(B.page, () => { const I = __island; return I.vitals.dead === true && document.querySelectorAll('#death-bags .death-bag').length === 2 && I.deathUI.bags.length === 2; }, null, 6000);
    await sleep(400);
    const dB = await ev(B, () => {
      const I = __island, btns = [...document.querySelectorAll('#death-bags .death-bag')];
      return { open: document.getElementById('death-screen').classList.contains('open'), ariaHidden: document.getElementById('death-screen').getAttribute('aria-hidden'), count: btns.length,
        items: btns.map((b) => ({ uid: b.dataset.uid, name: (b.querySelector('.bag-name') || {}).textContent || '', state: (b.querySelector('.bag-state') || {}).textContent || '', disabled: !!b.disabled, onCooldown: b.classList.contains('on-cooldown') })),
        bags: I.deathUI.bags.map((b) => ({ uid: b.uid, name: b.name, cooldownUntil: b.cooldownUntil, available: b.available })), alive: I.vitals.alive };
    });
    const dBg3 = dB.items.find((x) => x.uid === g3uid), dBg3bag = dB.bags.find((x) => x.uid === g3uid), dBb0 = dB.items.find((x) => x.uid === b0uid);
    check("killing B: B's death list contains exactly B's own bag B0 ('Bob Base', Available) and the received G3 ('Trail Roll', disabled, 'Cooldown m:ss') with the preserved cooldownUntil; A's bags are absent",
      deathBReady && dB.open && dB.count === 2 && dB.items.length === 2 &&
      dB.items.some((x) => x.uid === b0uid) && dB.items.some((x) => x.uid === g3uid) &&
      !dB.items.some((x) => [g1uid, g2uid, g4uid].includes(x.uid)) &&
      dBb0 && dBb0.name === 'Bob Base' && dBb0.state === 'Available' && dBb0.disabled === false &&
      dBg3 && dBg3.name === 'Trail Roll' && /^Cooldown \d+:\d\d$/.test(dBg3.state) && dBg3.disabled === true && dBg3.onCooldown === true &&
      dBg3bag && dBg3bag.available === false && dBg3bag.cooldownUntil === g3coolBefore.cooldownUntil && dBg3bag.name === 'Trail Roll', { dB, g3coolBefore, g3uid, b0uid });

    // B random beach click → alive at dry shoreline; cooldown untouched.
    await sleep(150);
    const bRespawnBtn = await ev(B, () => { const b = document.getElementById('respawn-btn'); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, disabled: b.disabled, text: b.textContent.replace(/\s+/g, ' ').trim() }; });
    await sleep(1200);
    await B.page.mouse.click(bRespawnBtn.x, bRespawnBtn.y);
    const bRespawned = await waitFor(B.page, () => __island.vitals.alive === true && __island.vitals.dead === false, null, 6000);
    if (bRespawned) await sleep(900);
    await front(B);
    const bBeach = await ev(B, ({ f1, g3uid, bId, b0uid }) => {
      const I = __island; const info = window.__pb.beachInfo(f1);
      const g3 = I.bags.all.find((b) => __pb.uidOf(b) === g3uid), b0 = I.bags.all.find((b) => __pb.uidOf(b) === b0uid);
      return { ...info, alive: I.vitals.alive, health: I.vitals.health, inv: I.inventory.slots.map((s, i) => s ? { i, id: s.id, count: s.count } : null).filter(Boolean), g3cd: g3 && g3.cooldownUntil, g3owner: g3 && (g3.netOwner || g3.owner), b0cd: b0 && b0.cooldownUntil, deathBags: I.deathUI.bags.map((b) => ({ uid: b.uid, cooldownUntil: b.cooldownUntil, available: b.available })) };
    }, { f1, g3uid, bId, b0uid });
    check('B clicks RESPAWN AT RANDOM BEACH: alive at a dry, gently-sloped shoreline point (height 0.45-6, slope<=0.45, sea <0.2 reachable seaward within 160 m), starter kit; G3 cooldown and B0 remain unchanged',
      bRespawnBtn.disabled === false && /RANDOM BEACH/.test(bRespawnBtn.text) && bRespawned && bBeach.alive === true && bBeach.health === 100 &&
      bBeach.h >= 0.45 && bBeach.h <= 6 && bBeach.maxSlope <= 0.46 && bBeach.seaDist >= 4 && Math.abs(bBeach.y - bBeach.h) <= 0.3 &&
      bBeach.inv.length === 2 && bBeach.inv[0].id === 'rock' && bBeach.inv[1].id === 'torch' &&
      bBeach.g3cd === g3coolBefore.cooldownUntil && bBeach.g3owner === bId && bBeach.b0cd === 0 &&
      bBeach.deathBags.find((b) => b.uid === g3uid) && bBeach.deathBags.find((b) => b.uid === g3uid).cooldownUntil === g3coolBefore.cooldownUntil, { bRespawnBtn, bRespawned, bBeach });

    // ======================= 8. second death A: ticking countdown, no G3, random beach ====
    await front(B);
    await give(B, [['hammer', 1], ['chest', 1], ['build_plan', 1], ['wood', 600]]);
    const bReInv = await snap(B);
    check('after B respawns, re-give B hammer/chest/build_plan/wood; B inventory is back for the non-owner + gate checks',
      invTotal(bReInv.inv, 'hammer') === 1 && invTotal(bReInv.inv, 'chest') === 1 && invTotal(bReInv.inv, 'build_plan') === 1 && invTotal(bReInv.inv, 'wood') === 600, bReInv);

    await front(A);
    await ev(A, () => { __island.inventory.setLocked(true); document.getElementById('overlay').style.display = 'none'; });
    const tKill2 = Date.now();
    await ev(A, () => { __island.damagePlayer(999, 'probe'); });
    const death2Ready = await waitFor(A.page, () => { const I = __island; return I.vitals.dead === true && document.querySelectorAll('#death-bags .death-bag').length === 3 && I.deathUI.bags.length === 3; }, null, 6000);
    await sleep(400);
    const d2a = await readDeath();
    await sleep(1450);
    const d2b = await readDeath();
    const d2g1a = d2a.items.find((x) => x.uid === g1uid), d2g2a = d2a.items.find((x) => x.uid === g2uid), d2g4a = d2a.items.find((x) => x.uid === g4uid);
    const d2g1b = d2b.items.find((x) => x.uid === g1uid), d2g2b = d2b.items.find((x) => x.uid === g2uid);
    const s1a = parseClock(d2g1a && d2g1a.state), s1b = parseClock(d2g1b && d2g1b.state), s2a = parseClock(d2g2a && d2g2a.state), s2b = parseClock(d2g2b && d2g2b.state);
    check("second death: A's list shows only the 3 bags A still owns (G1,G2 on 'Cooldown m:ss' and disabled, far G4 'Available'/enabled); G3 (given to B) is absent; RANDOM BEACH button enabled",
      death2Ready && d2a.open && d2a.count === 3 && d2a.items.length === 3 && d2a.items.map((x) => x.uid).join('|') === [g1uid, g2uid, g4uid].join('|') &&
      !d2a.items.some((x) => x.uid === g3uid) &&
      d2g1a && /^Cooldown \d+:\d\d$/.test(d2g1a.state) && d2g1a.disabled === true && d2g1a.onCooldown === true &&
      d2g2a && /^Cooldown \d+:\d\d$/.test(d2g2a.state) && d2g2a.disabled === true && d2g2a.onCooldown === true &&
      d2g4a && d2g4a.name === 'Far Ridge' && d2g4a.state === 'Available' && d2g4a.disabled === false &&
      d2a.bags.find((b) => b.uid === g4uid) && d2a.bags.find((b) => b.uid === g4uid).cooldownUntil === 0 && d2a.bags.find((b) => b.uid === g4uid).available === true &&
      d2a.bags.find((b) => b.uid === g1uid).available === false && d2a.bags.find((b) => b.uid === g2uid).available === false &&
      d2a.btn.disabled === false && /RANDOM BEACH/.test(d2a.btn.text), { d2a, d2b });
    check('the on-cooldown countdown is live: after ~1.4 s the Cooldown m:ss text on G1 and G2 ticks down (parsed seconds decrease) while buttons stay disabled and cooldownUntil timestamps do not move',
      s1a !== null && s1b !== null && s1b < s1a && s2a !== null && s2b !== null && s2b < s2a &&
      d2g1b.disabled === true && d2g2b.disabled === true && d2g1b.state !== d2g1a.state &&
      d2b.bags.find((b) => b.uid === g1uid).cooldownUntil === d2a.bags.find((b) => b.uid === g1uid).cooldownUntil &&
      d2b.bags.find((b) => b.uid === g2uid).cooldownUntil === d2a.bags.find((b) => b.uid === g2uid).cooldownUntil &&
      d2b.bags.find((b) => b.uid === g4uid).cooldownUntil === 0, { g1: [d2g1a && d2g1a.state, d2g1b && d2g1b.state], g2: [d2g2a && d2g2a.state, d2g2b && d2g2b.state], t1: d2a.bags, t2: d2b.bags });
    await shot(A.page, 'base_game_bag_death_list.png');

    // Click dedicated #respawn-btn (random beach) → dry shoreline; cooldowns unchanged.
    const rbtn = await ev(A, () => { const b = document.getElementById('respawn-btn'); const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
    await sleep(150);
    await A.page.mouse.click(rbtn.x, rbtn.y);
    const respawned2 = await waitFor(A.page, () => __island.vitals.alive === true && __island.vitals.dead === false, null, 6000);
    if (respawned2) await sleep(900);
    await front(A);
    const afterR2 = await ev(A, ({ f1, g1uid, g2uid, g4uid }) => {
      const I = __island, info = window.__pb.beachInfo(f1);
      const inv = I.inventory.slots.map((s, i) => s ? { i, id: s.id, count: s.count } : null).filter(Boolean);
      return { ...info, alive: I.vitals.alive, health: I.vitals.health, hunger: I.vitals.hunger, water: I.vitals.water, inv, vm: I.vm, selected: I.inventory.selected,
        bags: I.deathUI.bags.map((b) => ({ uid: b.uid, name: b.name, cooldownUntil: b.cooldownUntil, available: b.available })),
        recs: I.bags.all.filter((b) => (b.netOwner || b.owner) === I.multiplayer.id).map((b) => ({ uid: __pb.uidOf(b), cooldownUntil: b.cooldownUntil })), deathOpen: document.getElementById('death-screen').classList.contains('open') };
    }, { f1, g1uid, g2uid, g4uid });
    const cd1 = d2b.bags.find((b) => b.uid === g1uid).cooldownUntil, cd2 = d2b.bags.find((b) => b.uid === g2uid).cooldownUntil;
    const r2bags = afterR2.bags;
    check('clicking RESPAWN AT RANDOM BEACH: A respawns alive at a dry gently-sloped shoreline point (not the base), full vitals + starter kit; bag cooldowns (G1/G2) are unchanged and G4 remains off cooldown',
      respawned2 && afterR2.alive === true && afterR2.health === 100 && afterR2.hunger >= 99.5 && afterR2.water >= 99.5 &&
      afterR2.h >= 0.45 && afterR2.h <= 6 && afterR2.maxSlope <= 0.46 && afterR2.seaDist >= 4 && Math.abs(afterR2.y - afterR2.h) <= 0.3 && afterR2.distBase > 100 &&
      afterR2.inv.length === 2 && afterR2.inv[0].id === 'rock' && afterR2.inv[1].id === 'torch' && afterR2.vm === 'rock' && afterR2.selected === 0 && afterR2.deathOpen === false &&
      r2bags.length === 3 && r2bags.find((b) => b.uid === g1uid).cooldownUntil === cd1 && r2bags.find((b) => b.uid === g2uid).cooldownUntil === cd2 && r2bags.find((b) => b.uid === g4uid).cooldownUntil === 0 &&
      afterR2.recs.find((b) => b.uid === g1uid).cooldownUntil === cd1 && afterR2.recs.find((b) => b.uid === g2uid).cooldownUntil === cd2, { afterR2, cd1, cd2 });

    // ======================= 9. post-respawn gives + Tool Cupboard ============
    await front(A);
    await ev(A, () => { __island.inventory.setLocked(true); document.getElementById('overlay').style.display = 'none'; });
    await give(A, [['tool_cupboard', 2], ['hammer', 1], ['chest', 2], ['stone', 5], ['build_plan', 2], ['wood', 3000]]);
    const aInv2 = await snap(A);
    check('after the second respawn A is re-given the cupboard/chest/hammer/stone/build_plan/wood kit in hotbar order (rock 24, torch 25, cupboard 26, hammer 27, chest 28, stone 29)',
      invTotal(aInv2.inv, 'tool_cupboard') === 2 && invTotal(aInv2.inv, 'hammer') === 1 && invTotal(aInv2.inv, 'chest') === 2 && invTotal(aInv2.inv, 'stone') === 5 &&
      invTotal(aInv2.inv, 'build_plan') === 2 && invTotal(aInv2.inv, 'wood') === 3000 &&
      aInv2.inv.find((s) => s.i === 26).id === 'tool_cupboard' && aInv2.inv.find((s) => s.i === 27).id === 'hammer' && aInv2.inv.find((s) => s.i === 28).id === 'chest' && aInv2.inv.find((s) => s.i === 29).id === 'stone', aInv2);

    // Warp near F1 south, equip cupboard, aim at BARE GROUND (6 m south, away from foundation).
    await front(A);
    await ev(A, () => { __island.inventory.selectHotbar(2); });
    await sleep(200);
    const bareAim = await ev(A, async ({ f1 }) => {
      const I = __island;
      const stand = [f1.x, f1.z + 9.5];
      I.warp(stand[0], stand[1]); I.player.vel.set(0, 0, 0); I.tick(0.001);
      await window.__pb.sleep(320);
      const tx = f1.x, tz = f1.z + 4.2, ty = I.sampleTerrain(tx, tz) + 0.04;
      const e = I.camera.position; const dx = tx - e.x, dz = tz - e.z, dy = ty - e.y;
      I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
      await window.__pb.sleep(320); I.deploy.update(0);
      const pv = I.deploy.preview;
      const cnt = (id) => { let n = 0; for (const s of I.inventory.slots) if (s && s.id === id) n += s.count; return n; };
      const before = { cups: I.cupboards.all.length, inv: cnt('tool_cupboard'), vm: I.vm, held: I.deploy.held() };
      const ok = I.deploy.place();
      return { stand, target: [tx, +ty.toFixed(2), tz], ghost: I.deploy.ghostVisible, ghostKind: I.deploy.ghostKind, vm: I.vm, held: I.deploy.held(),
        pv: pv && { type: pv.type, valid: !!pv.valid, reason: pv.reason || null, x: +pv.x.toFixed(2), z: +pv.z.toFixed(2), base: +pv.base.toFixed(2), supportType: pv.supportType }, ok, before, after: { cups: I.cupboards.all.length, inv: cnt('tool_cupboard') } };
    }, { f1 });
    // Server-side bare-ground rejection: raw deploy:add aimed at the same bare-ground spot.
    const bareTerrain = await ev(A, ({ f1 }) => __island.sampleTerrain(f1.x, f1.z + 4.2), { f1 });
    await rawOp(A, 'deploy:add', { nid: 9001, type: 'tool_cupboard', data: { hostNid: null, x: f1.x, z: f1.z + 4.2, base: +bareTerrain.toFixed(3), yaw: 0, supportType: 'ground' } });
    await sleep(450);
    const bareSrv = await ev(A, () => ({ cups: __island.cupboards.all.length, inv: window.__pb.cnt('tool_cupboard'), reject: __island.multiplayer.stats.lastDeployReject, chat: __island.multiplayer.chat.messages.slice(-3).map((m) => m.text) }));
    check('Tool Cupboard on BARE GROUND: the client has no preview/ghost and deploy.place() is false with nothing consumed; a raw deploy:add gets server rejection not_on_foundation and no record',
      bareAim.vm === 'tool_cupboard' && bareAim.held === 'tool_cupboard' && bareAim.pv === null && bareAim.ghost === false && bareAim.ok === false &&
      bareAim.before.cups === 0 && bareAim.after.cups === 0 && bareAim.before.inv === 2 && bareAim.after.inv === 2 &&
      bareSrv.cups === 0 && bareSrv.inv === 2 && bareSrv.reject && bareSrv.reject.reason === 'not_on_foundation' && bareSrv.chat.some((t) => /Placement rejected: not on foundation/.test(t)),
      { bareAim, bareSrv });

    // Aim at F1 (cupboard spot x=F1.x+0.62) from the south and place C1.
    const c1tx = +(f1.x + 0.62).toFixed(2), c1tz = +f1.z.toFixed(2);
    const cup1 = await ev(A, async ({ f1, tx, tz }) => {
      const I = __island;
      const stand = [tx, f1.z + 2.7];
      I.warp(stand[0], stand[1]); I.player.vel.set(0, 0, 0); I.tick(0.001);
      await window.__pb.sleep(320);
      const e = I.camera.position; const dx = tx - e.x, dz = tz - e.z, dy = f1.top + 0.02 - e.y;
      I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
      await window.__pb.sleep(340); I.deploy.update(0);
      const pv = I.deploy.preview;
      const cnt = (id) => { let n = 0; for (const s of I.inventory.slots) if (s && s.id === id) n += s.count; return n; };
      const invBefore = cnt('tool_cupboard');
      const out = { stand, invBefore, ghost: I.deploy.ghostVisible, ghostKind: I.deploy.ghostKind,
        pv: pv && { type: pv.type, valid: !!pv.valid, reason: pv.reason || null, x: +pv.x.toFixed(3), z: +pv.z.toFixed(3), base: +pv.base.toFixed(3), yaw: +pv.yaw.toFixed(3), supportType: pv.supportType, hostId: pv.hostId, w: pv.width, d: pv.depth, h: pv.height } };
      if (pv && pv.valid && pv.type === 'tool_cupboard') out.ok = I.deploy.place(); else out.ok = false;
      out.invAfter = cnt('tool_cupboard'); out.after = I.cupboards.all.length;
      const rec = I.deploy.placed.filter((q) => q.type === 'tool_cupboard').slice(-1)[0];
      if (rec && out.ok) {
        rec.group.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(rec.group); const size = box.getSize(new THREE.Vector3());
        out.rec = window.__pb.cupRec(rec); out.uid = window.__pb.uidOf(rec);
        out.spec = { w: rec.width, d: rec.depth, h: rec.height };
        out.mesh = { kids: rec.group.children.length, size: [+size.x.toFixed(3), +size.y.toFixed(3), +size.z.toFixed(3)], model: rec.group.userData.toolCupboardModel === true, modelType: rec.group.userData.modelType || null, groupName: rec.group.name };
        out.collider = { active: !!rec.colliderActive, inColliders: I.colliders.includes(rec.collider), y0: rec.collider.y0, y1: rec.collider.y1, t: rec.collider.t };
        out.base = rec.base; out.hostId = rec.hostId != null ? rec.hostId : null; out.supportType = rec.supportType || '';
      }
      return out;
    }, { f1, tx: c1tx, tz: c1tz });
    const cup = cup1.rec || null;
    const cupUid = cup1.uid || '';
    const bCupOk = cupUid ? await waitFor(B.page, (uid) => { const c = __island.cupboards.all.find((q) => __pb.uidOf(q) === uid); return !!c && Array.isArray(c.authorized) && c.authorized.length === 0; }, cupUid, 6000) : false;
    const bCup = cupUid ? await ev(B, (uid) => { const c = __island.cupboards.all.find((q) => __pb.uidOf(q) === uid); return c ? __pb.cupRec(c) : null; }, cupUid) : null;
    const cupSz = cup1.mesh ? sorted3(cup1.mesh.size) : null;
    check('Tool Cupboard on FOUNDATION: warped aim previews a valid foundation-supported ghost; deploy.place() records owner A, authorized [], dims 1.15 x 0.70 x 1.68, consumes one item',
      !!cup1.pv && cup1.pv.valid && cup1.pv.type === 'tool_cupboard' && cup1.pv.supportType === 'foundation_sq' && cup1.pv.hostId === f1.id && Math.abs(cup1.pv.base - f1.top) < 0.002 && cup1.ghost === true && cup1.ghostKind === 'tool_cupboard' && cup1.ok === true &&
      cup1.invBefore === 2 && cup1.invAfter === 1 && cup1.after === 1 && !!cup && cup.owner === aId && Array.isArray(cup.authorized) && cup.authorized.length === 0 &&
      cup.width === 1.15 && cup.depth === 0.7 && cup.height === 1.68 && cup.supportType === 'foundation_sq' && cup.hostId === f1.id && Math.abs(cup.base - f1.top) < 1e-6, cup1);
    check('Tool Cupboard carries a real multi-part model (~1.15 x 0.70 x 1.68 m), is an active solid oriented-box collider at F1 top..+1.68, and B sees it replicated with authorized []',
      !!cup1.mesh && cup1.mesh.kids > 20 && cup1.mesh.model === true && cup1.mesh.modelType === 'tool-cupboard' && !!cupSz &&
      Math.abs(cupSz[0] - 0.7) < 0.06 && Math.abs(cupSz[1] - 1.15) < 0.06 && Math.abs(cupSz[2] - 1.68) < 0.06 &&
      !!cup1.collider && cup1.collider.active === true && cup1.collider.inColliders === true && cup1.collider.t === 4 && Math.abs(cup1.collider.y0 - f1.top) < 1e-6 && Math.abs(cup1.collider.y1 - (f1.top + 1.68)) < 1e-6 && bCupOk && bCup && bCup.owner === aId && bCup.authorized.length === 0,
      cup1 && { mesh: cup1.mesh, spec: cup1.spec, sorted: cupSz, collider: cup1.collider, bCup, bCupOk });

    // Second cupboard within 60 m (on F2, ~24 m away) → preview invalid reason + place false; raw op → server cupboard_too_close.
    const cup2aim = await ev(A, async ({ f2 }) => {
      const I = __island;
      const stand = [f2.x, f2.z + 2.7];
      I.warp(stand[0], stand[1]); I.player.vel.set(0, 0, 0); I.tick(0.001);
      await window.__pb.sleep(320);
      const e = I.camera.position; const dx = f2.x - e.x, dz = f2.z - e.z, dy = f2.top + 0.02 - e.y;
      I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
      await window.__pb.sleep(340); I.deploy.update(0);
      const pv = I.deploy.preview;
      const n = I.cupboards.all.length; const cnt = window.__pb.cnt('tool_cupboard');
      const ok = I.deploy.place();
      return { ghost: I.deploy.ghostVisible, ghostKind: I.deploy.ghostKind, pv: pv && { type: pv.type, valid: !!pv.valid, reason: pv.reason || null, x: +pv.x.toFixed(2), z: +pv.z.toFixed(2), base: +pv.base.toFixed(2) }, ok, before: { n, inv: cnt }, after: { n: I.cupboards.all.length, inv: window.__pb.cnt('tool_cupboard') } };
    }, { f2 });
    await rawOp(A, 'deploy:add', { nid: 9002, type: 'tool_cupboard', data: { hostNid: f2.id, x: f2.x, z: f2.z, base: +f2.top.toFixed(4), yaw: 0, supportType: 'foundation_sq' } });
    await sleep(450);
    const cup2srv = await ev(A, () => ({ n: __island.cupboards.all.length, inv: window.__pb.cnt('tool_cupboard'), reject: __island.multiplayer.stats.lastDeployReject, chat: __island.multiplayer.chat.messages.slice(-3).map((m) => m.text) }));
    check("second Tool Cupboard on F2 (~24 m away, <60 m min separation): preview is invalid ('too close to another Tool Cupboard'), deploy.place() is false with no record/item consumed; raw deploy:add is rejected by the server as cupboard_too_close",
      !!cup2aim.pv && cup2aim.pv.valid === false && cup2aim.pv.reason === 'too close to another Tool Cupboard' && cup2aim.ghost === true && cup2aim.ghostKind === 'tool_cupboard' && cup2aim.ok === false &&
      cup2aim.before.n === 1 && cup2aim.after.n === 1 && cup2aim.before.inv === 1 && cup2aim.after.inv === 1 &&
      cup2srv.n === 1 && cup2srv.inv === 1 && cup2srv.reject && cup2srv.reject.reason === 'cupboard_too_close' && cup2srv.chat.some((t) => /Placement rejected: cupboard too close/.test(t)),
      { cup2aim, cup2srv });

    // World view screenshot: F1 with the placed Tool Cupboard + the bag on the
    // foundation (Rock in hand so no placement ghost overlays the scene).
    await front(A);
    await ev(A, async ({ f1 }) => {
      const I = __island;
      I.inventory.selectHotbar(0);
      I.warp(f1.x + 0.3, f1.z + 5.8); I.player.vel.set(0, 0, 0); I.tick(0.001);
      await new Promise((r) => setTimeout(r, 350));
      const e = I.camera.position;
      const dx = (f1.x - 0.05) - e.x, dz = f1.z - e.z, dy = (f1.top + 0.75) - e.y;
      I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
      await new Promise((r) => setTimeout(r, 420));
      I.deploy.update(0);
    }, { f1 });
    await shot(A.page, 'base_game_cupboard_world.png');

    // Aim at C1 & E tap self-authorization.
    const cupStand = cup ? [cup.x, (cup.z + 2.1)] : [c1tx, f1.z + 2.1];
    const aimCup = cupUid ? await ev(A, ({ uid, stand }) => window.__pb.aimUid(uid, stand[0], stand[1], 'cupboard', 0.9, 'under'), { uid: cupUid, stand: cupStand }) : { ok: false };
    const cupUnder = cupUid ? await ev(A, () => { const u = __island.cupboards.underCrosshair(); return u ? { uid: u.uid, owner: u.owner, authorized: u.authorized } : null; }) : null;
    check('A aims at the Tool Cupboard: cupboards.underCrosshair() / deployExtras.underCrosshair().cupboard return C1 within reach',
      !!aimCup.ok && !!cupUnder && cupUnder.uid === cupUid && cupUnder.owner === aId && Array.isArray(cupUnder.authorized) && cupUnder.authorized.length === 0, { aimCup, cupUnder });

    await front(A);
    await ev(A, () => { __island.inventory.setLocked(true); });
    await sleep(150);
    await A.page.keyboard.down('KeyE'); await sleep(55); await A.page.keyboard.up('KeyE');
    const tap1 = await waitFor(A.page, (aId) => __island.cupboards.all.some((c) => c.authorized.includes(aId)), aId, 4000);
    const bTap1 = await waitFor(B.page, (aId) => __island.cupboards.all.some((c) => c.authorized.includes(aId)), aId, 4000);
    await sleep(250);
    const tap1s = await ev(A, ({ uid, aId }) => { const I = __island, c = I.cupboards.all.find((q) => __pb.uidOf(q) === uid); return { auth: c ? c.authorized.slice() : null, isAuth: I.cupboards.isAuthorized(uid), bAuth: null }; }, { uid: cupUid, aId });
    const bTap1s = await ev(B, ({ uid, aId }) => { const I = __island, c = I.cupboards.all.find((q) => __pb.uidOf(q) === uid); return { auth: c ? c.authorized.slice() : null, isAuth: I.cupboards.isAuthorized(uid), selfAuth: c ? c.authorized.includes(I.multiplayer.id) : null }; }, { uid: cupUid, aId });
    check('real quick E tap on the cupboard authorizes A: authorized becomes [A.id] exactly once (both pages), A isAuthorized true, B isAuthorized false',
      tap1 && bTap1 && tap1s.auth && tap1s.auth.length === 1 && tap1s.auth[0] === aId && tap1s.isAuth === true && bTap1s.auth && bTap1s.auth.length === 1 && bTap1s.auth[0] === aId && bTap1s.isAuth === false && bTap1s.selfAuth === false,
      { tap1, bTap1, tap1s, bTap1s });

    // While A is authorized: place two chests on F2 (empty X at z+0.65, contents Y at z-0.65).
    const chestRes = await ev(A, async ({ f2, aId }) => {
      const I = __island;
      const out = { placed: [], pv: [] };
      const cnt = (id) => window.__pb.cnt(id);
      const hot = window.__pb.hotbarFor('chest');
      I.inventory.selectHotbar(hot);
      for (const zOff of [0.65, -0.65]) {
        const tx = f2.x, tz = f2.z + zOff;
        const stand = [tx, f2.z + 2.2];
        I.warp(stand[0], stand[1]); I.player.vel.set(0, 0, 0); I.tick(0.001);
        await window.__pb.sleep(320);
        const e = I.camera.position; const dx = tx - e.x, dz = tz - e.z, dy = f2.top + 0.02 - e.y;
        I.setYaw(Math.atan2(-dx, -dz)); I.setPitch(Math.atan2(dy, Math.hypot(dx, dz)));
        await window.__pb.sleep(340); I.deploy.update(0);
        const pv = I.deploy.preview;
        out.pv.push(pv && { type: pv.type, valid: !!pv.valid, reason: pv.reason || null, x: +pv.x.toFixed(2), z: +pv.z.toFixed(2), base: +pv.base.toFixed(2), supportType: pv.supportType });
        if (pv && pv.valid && pv.type === 'chest') {
          const ok = I.deploy.place();
          const rec = I.deploy.placed.filter((q) => q.type === 'chest').slice(-1)[0];
          out.placed.push({ ok, id: rec ? rec.id : null, uid: rec ? rec.netUid || (I.multiplayer.id + ':e' + rec.id) : null, x: rec ? +rec.x.toFixed(2) : null, z: rec ? +rec.z.toFixed(2) : null, base: rec ? +rec.base.toFixed(2) : null, items: rec && rec.items ? rec.items.filter(Boolean).length : null });
        } else out.placed.push({ ok: false, reason: pv && pv.reason });
      }
      out.invAfter = cnt('chest'); out.chestCount = I.deploy.chests.length;
      return out;
    }, { f2, aId });
    const chestX = chestRes.placed[0] && chestRes.placed[0].ok ? chestRes.placed[0] : null;
    const chestY = chestRes.placed[1] && chestRes.placed[1].ok ? chestRes.placed[1] : null;
    const bChestSeen = (chestX && chestY) ? await waitFor(B.page, (uids) => uids.every((u) => __island.deploy.chests.some((c) => c.netUid === u)), [chestX.uid, chestY.uid], 6000) : false;
    check('while A is authorized, two Chests are placed on F2 at z+0.65 / z-0.65 (~24 m from C1, inside the 30 m radius; authorized placement allowed): ownership A, B sees both, chest stack 2->0',
      chestX && chestY && chestRes.pv.every((p) => p && p.valid && p.type === 'chest' && p.supportType === 'foundation_sq') && chestRes.chestCount === 2 && chestRes.invAfter === 0 && bChestSeen, chestRes);
    // Put items into Y via server-authoritative chest:set; then verify both pages see the contents.
    if (chestY) {
      await rawOp(A, 'chest:set', { uid: chestY.uid, items: [{ id: 'stone', count: 5 }] });
      await sleep(400);
      const yItemsA = await ev(A, (uid) => { const c = __island.deploy.chests.find((q) => q.netUid === uid); return c && c.items ? c.items.filter(Boolean).map((s) => ({ id: s.id, count: s.count })) : null; }, chestY.uid);
      const yItemsB = await ev(B, (uid) => { const c = __island.deploy.chests.find((q) => q.netUid === uid); return c && c.items ? c.items.filter(Boolean).map((s) => ({ id: s.id, count: s.count })) : null; }, chestY.uid);
      check('chest Y is filled with 5 stone through chest:set and both pages converge on the stored contents (test fixture for the container refusal)',
        !!yItemsA && yItemsA.length === 1 && yItemsA[0].id === 'stone' && yItemsA[0].count === 5 && !!yItemsB && yItemsB.length === 1 && yItemsB[0].id === 'stone' && yItemsB[0].count === 5, { yItemsA, yItemsB });
    }

    // Re-aim at C1 (the chest placements warped A to F2), then tap again → deauthorizes A.
    await front(A);
    await ev(A, () => { __island.inventory.setLocked(true); });
    if (cupUid) await ev(A, ({ uid, stand }) => window.__pb.aimUid(uid, stand[0], stand[1], 'cupboard', 0.9, 'under'), { uid: cupUid, stand: cupStand });
    await sleep(180);
    await A.page.keyboard.down('KeyE'); await sleep(55); await A.page.keyboard.up('KeyE');
    const tap2A = await waitFor(A.page, (aId) => __island.cupboards.all.every((c) => !c.authorized.includes(aId)), aId, 4000);
    const tap2B = await waitFor(B.page, (aId) => __island.cupboards.all.every((c) => !c.authorized.includes(aId)), aId, 4000);
    await sleep(200);
    const tap2s = await ev(A, (uid) => ({ auth: __island.cupboards.underCrosshair() ? __island.cupboards.underCrosshair().authorized : null, isAuth: __island.cupboards.isAuthorized(uid) }), cupUid);
    check('a second real E tap removes A from the authorization list ([], isAuthorized false) on both pages (single toggle per tap)',
      tap2A && tap2B && tap2s.auth && tap2s.auth.length === 0 && tap2s.isAuth === false, { tap2A, tap2B, tap2s });

    // Hold E (unauthorized) → radial; inspect labels + styles.
    await front(A);
    await A.page.keyboard.down('KeyE');
    await sleep(520);
    const cupRadOpen = await waitFor(A.page, () => __island.cupboards.radialOpen === true, null, 1500);
    const radCupUnauth = await ev(A, () => window.__pb.radialInfo('cupboard'));
    const labelsCheck = ['Authorize', 'Clear authorization list'];
    check("holding E on C1 while unauthorized opens the shared #radial with exactly 2 .wedge.action wedges: 'Authorize' enabled, 'Clear authorization list' disabled; hub 'Tool Cupboard' ds 'You are not authorized · 0 authorized'",
      cupRadOpen && radCupUnauth.open && radCupUnauth.count === 2 && radCupUnauth.labels.join('|') === labelsCheck.join('|') && radCupUnauth.labelsVisible.every(Boolean) &&
      radCupUnauth.actionKeys.join('|') === 'authorize|clear' && radCupUnauth.disabledClass.join('|') === 'false|true' && radCupUnauth.ariaDisabled.join('|') === 'false|true' && radCupUnauth.enabledFlags.join('|') === '1|0' &&
      radCupUnauth.hi === -1 && radCupUnauth.hubNm === 'Tool Cupboard' && radCupUnauth.hubDs === 'You are not authorized · 0 authorized' && radCupUnauth.hubIcon === true &&
      radCupUnauth.roles.every((r) => r === 'menuitem') && radCupUnauth.radialDisplay === 'flex' && radCupUnauth.bodyRadialOpen === true, radCupUnauth);
    check('cupboard radial reuses the shared wheel styling: 760 px cream ring, 400 px rgba(20,27,35,.78) hub, red hub glyph 144 px / red wedge glyph 72 px, aria labels present, same geometry as the bag wheel',
      !!radCupUnauth.ring && radCupUnauth.ring.width === '760px' && radCupUnauth.ring.height === '760px' && radCupUnauth.ring.radius === '50%' && /247, 240, 227/.test(radCupUnauth.ring.bg) &&
      !!radCupUnauth.hub && radCupUnauth.hub.width === '400px' && radCupUnauth.hub.height === '400px' && radCupUnauth.hub.bg === 'rgba(20, 27, 35, 0.78)' &&
      radCupUnauth.hubIconColor === 'rgb(226, 87, 75)' && radCupUnauth.hubIconWidth === '144px' && radCupUnauth.wedgeIconColor === 'rgb(201, 64, 58)' && radCupUnauth.wedgeIconWidth === '72px' &&
      radCupUnauth.ariaLabels[0] === 'Authorize yourself on this Tool Cupboard' && radCupUnauth.ariaLabels[1] === 'Clear authorization list (authorized players only)' && radCupUnauth.dialogOpen === false, radCupUnauth);

    // Hover wedge 1 (disabled Clear) & release E → private refusal notice, list unchanged.
    await ev(A, () => { __island.cupboards.hoverWedge(1); });
    await sleep(140);
    const radCupUnauthHi = await ev(A, () => window.__pb.radialInfo('cupboard'));
    await A.page.keyboard.up('KeyE');
    await sleep(350);
    const clearRefused = await ev(A, () => ({ auth: __island.cupboards.all[0].authorized.slice(), radialOpen: __island.cupboards.radialOpen, held: __island.cupboards.heldGesture, chat: __island.multiplayer.chat.messages.slice(-3).map((m) => m.text), lastReject: __island.cupboards.lastReject, isAuth: __island.cupboards.isAuthorized(0) }));
    // Also prove the server refuses raw clear while unauthorized.
    await rawOp(A, 'cupboard:clear', { uid: cupUid });
    await sleep(400);
    const clearSrvRefused = await ev(A, () => ({ auth: __island.cupboards.all[0].authorized.slice(), lastReject: __island.cupboards.lastReject, chat: __island.multiplayer.chat.messages.slice(-2).map((m) => m.text) }));
    check("choosing Clear while unauthorized is refused with a private notice ('Only an authorized player can clear this Tool Cupboard list.'), list stays empty, radial closes; raw cupboard:clear is rejected by the server as not_authorized with the same private message",
      radCupUnauthHi.hi === 1 && radCupUnauthHi.disabledClass[1] === true && radCupUnauthHi.selected && radCupUnauthHi.selected.idx === '1' &&
      clearRefused.radialOpen === false && clearRefused.auth.length === 0 && clearRefused.held === null && !clearRefused.isAuth &&
      clearRefused.chat.some((t) => t === 'Only an authorized player can clear this Tool Cupboard list.') &&
      clearSrvRefused.auth.length === 0 && clearSrvRefused.lastReject && clearSrvRefused.lastReject.reason === 'not_authorized' && clearSrvRefused.lastReject.op === 'cupboard:clear' &&
      clearSrvRefused.chat.some((t) => t === 'Only an authorized player can clear this Tool Cupboard list.'),
      { radCupUnauthHi: { hi: radCupUnauthHi.hi, disabledClass: radCupUnauthHi.disabledClass, selected: radCupUnauthHi.selected }, clearRefused, clearSrvRefused });

    // Authorize via wedge 0 (unauthorized wheel, real E hold/release).
    await front(A);
    await A.page.keyboard.down('KeyE');
    await sleep(520);
    const radAuthOpen = await waitFor(A.page, () => __island.cupboards.radialOpen === true, null, 1500);
    const hov0 = await ev(A, () => __island.cupboards.hoverWedge(0));
    await A.page.keyboard.up('KeyE');
    const radAuthApplied = await waitFor(A.page, (aId) => __island.cupboards.all.some((c) => c.authorized.length === 1 && c.authorized[0] === aId), aId, 4000);
    await sleep(350);
    const radAuthState = await ev(A, ({ uid, aId }) => ({ auth: __island.cupboards.all[0].authorized.slice(), isAuth: __island.cupboards.isAuthorized(uid), radialOpen: __island.cupboards.radialOpen }), { uid: cupUid, aId });
    const bRadAuth = await ev(B, () => ({ auth: __island.cupboards.all[0].authorized.slice() }));
    check('release over the Authorize wedge authorizes A through the radial (one id in the list, both pages agree), radial closes; no duplicate/double-toggle',
      radAuthOpen && hov0 === true && radAuthApplied && radAuthState.auth.length === 1 && radAuthState.auth[0] === aId && radAuthState.isAuth === true && radAuthState.radialOpen === false && bRadAuth.auth.length === 1 && bRadAuth.auth[0] === aId, { radAuthOpen, hov0, radAuthApplied, radAuthState, bRadAuth });

    // Authorized radial: labels Deauthorize/Clear enabled; Escape cancels without toggling; screenshot.
    await front(A);
    await A.page.keyboard.down('KeyE');
    await sleep(520);
    const radAuthOpen2 = await waitFor(A.page, () => __island.cupboards.radialOpen === true, null, 1500);
    const radCupAuth = await ev(A, () => window.__pb.radialInfo('cupboard'));
    await ev(A, () => { __island.cupboards.hoverWedge(0); });
    await sleep(160);
    const radCupAuthHi = await ev(A, () => window.__pb.radialInfo('cupboard'));
    await shot(A.page, 'base_game_cupboard_radial.png');
    check("authorized radial is dynamic: first label 'Deauthorize', Clear enabled (aria-disabled false, no .disabled), hub ds 'You are authorized · 1 authorized'; hovering wedge 0 highlights it",
      radAuthOpen2 && radCupAuth.open && radCupAuth.labels.join('|') === 'Deauthorize|Clear authorization list' && radCupAuth.labelsVisible.every(Boolean) &&
      radCupAuth.disabledClass.join('|') === 'false|false' && radCupAuth.ariaDisabled.join('|') === 'false|false' && radCupAuth.enabledFlags.join('|') === '1|1' &&
      radCupAuth.actionKeys.join('|') === 'deauthorize|clear' && radCupAuth.hubNm === 'Tool Cupboard' && radCupAuth.hubDs === 'You are authorized · 1 authorized' &&
      radCupAuthHi.hi === 0 && radCupAuthHi.hiClass[0] === true && radCupAuthHi.selected && radCupAuthHi.selected.label === 'Deauthorize' && radCupAuthHi.hubDs === 'Remove yourself from this cupboard',
      { radCupAuth, radCupAuthHi: { hi: radCupAuthHi.hi, hiClass: radCupAuthHi.hiClass, selected: radCupAuthHi.selected, hubDs: radCupAuthHi.hubDs } });
    await A.page.keyboard.press('Escape');
    await sleep(220);
    await A.page.keyboard.up('KeyE');
    await sleep(300);
    const afterCupEsc = await ev(A, ({ uid, aId }) => ({ open: __island.cupboards.radialOpen, auth: __island.cupboards.all[0].authorized.slice(), isAuth: __island.cupboards.isAuthorized(uid), length: __island.cupboards.all[0].authorized.length, chat: __island.multiplayer.chat.messages.slice(-2).map((m) => m.text) }), { uid: cupUid, aId });
    check('real Escape cancels the authorized cupboard radial without applying Deauthorize (list stays [A], length 1; no double-toggle on key release)',
      afterCupEsc.open === false && afterCupEsc.auth.length === 1 && afterCupEsc.auth[0] === aId && afterCupEsc.isAuth === true && afterCupEsc.length === 1, afterCupEsc);

    // Tap two more times: each tap is exactly one toggle (authorized->[], []->[aId]) and list length stays 1 (dedup / no disagreement).
    await front(A);
    await ev(A, () => { __island.inventory.setLocked(true); });
    await sleep(120);
    await A.page.keyboard.down('KeyE'); await sleep(55); await A.page.keyboard.up('KeyE');
    const tap3A = await waitFor(A.page, (aId) => __island.cupboards.all.every((c) => c.authorized.length === 0), aId, 4000);
    await sleep(220);
    const tap3s = await ev(A, (uid) => ({ auth: __island.cupboards.all[0].authorized.slice(), isAuth: __island.cupboards.isAuthorized(uid) }), cupUid);
    await A.page.keyboard.down('KeyE'); await sleep(55); await A.page.keyboard.up('KeyE');
    const tap4A = await waitFor(A.page, (aId) => __island.cupboards.all.some((c) => c.authorized.length === 1 && c.authorized[0] === aId), aId, 4000);
    await sleep(220);
    const tap4s = await ev(A, (uid) => ({ auth: __island.cupboards.all[0].authorized.slice(), isAuth: __island.cupboards.isAuthorized(uid), chat: __island.multiplayer.chat.messages.slice(-2).map((m) => m.text) }), cupUid);
    check('tap and radial agree: from authorized, one E tap -> [] (not 1 after release), next tap -> [A] with deduplicated length 1; no client/server disagreement or duplicate ids',
      tap3A && tap3s.auth.length === 0 && tap3s.isAuth === false && tap4A && tap4s.auth.length === 1 && tap4s.auth[0] === aId && tap4s.isAuth === true, { tap3A, tap3s, tap4A, tap4s });

    // Clear via authorized radial: hover wedge 1 + release E.
    const chatNBeforeClear = await ev(A, () => __island.multiplayer.chat.messages.length);
    await front(A);
    await A.page.keyboard.down('KeyE');
    await sleep(520);
    const radClearOpen = await waitFor(A.page, () => __island.cupboards.radialOpen === true, null, 1500);
    const hov1 = await ev(A, () => __island.cupboards.hoverWedge(1));
    await sleep(120);
    await A.page.keyboard.up('KeyE');
    const clearedA = await waitFor(A.page, () => __island.cupboards.all.every((c) => c.authorized.length === 0), null, 4000);
    const clearedB = await waitFor(B.page, () => __island.cupboards.all.every((c) => c.authorized.length === 0), null, 4000);
    await sleep(350);
    const clearAfter = await ev(A, ({ uid, aId }) => ({ auth: __island.cupboards.all[0].authorized.slice(), isAuth: __island.cupboards.isAuthorized(uid), open: __island.cupboards.radialOpen, chatCount: __island.multiplayer.chat.messages.length }), { uid: cupUid, aId });
    const clearAfterB = await ev(B, () => ({ auth: __island.cupboards.all[0].authorized.slice(), isAuth: __island.cupboards.all[0].authorized.includes(__island.multiplayer.id) }));
    check('authorized Clear works via real radial selection (hover wedge 1 + E release): list becomes [] on both pages, A is no longer authorized, radial closes, no error chat',
      radClearOpen && hov1 === true && clearedA && clearedB && clearAfter.auth.length === 0 && clearAfter.isAuth === false && clearAfter.open === false && clearAfterB.auth.length === 0 && clearAfterB.isAuth === false &&
      clearAfter.chatCount === chatNBeforeClear, { clearAfter, clearAfterB, radClearOpen, hov1, chatNBeforeClear });

    // ==================== 10. build gate while A unauthorized ================
    // Find a clean foundation candidate inside 30 m whose ONLY block (unauthorized) is the cupboard gate.
    const gateScan = await ev(A, ({ f1, f2, aId }) => {
      const I = __island, B = I.build, rec = I.cupboards.all[0];
      const orig = rec.authorized.slice();
      const slots = [];
      const things = I.deploy.placed.map((q) => ({ x: Number(q.x) || 0, z: Number(q.z) || 0, type: q.type }));
      for (let dx = -15; dx <= 15; dx += 3) for (let dz = -15; dz <= 15; dz += 3) {
        if (dx === 0 && dz === 0) continue;
        const d = Math.hypot(dx, dz); if (d < 6 || d > 14) continue;
        const x = f1.x + dx, z = f1.z + dz;
        if (Math.abs(x - f2.x) < 2.5 && Math.abs(z - f2.z) < 2.5) continue;
        if (Math.abs(x - f1.x) <= 2 && Math.abs(z - f1.z) <= 2) continue;
        if (things.some((q) => Math.abs(x - q.x) < 2.5 && Math.abs(z - q.z) < 2.5)) continue;
        const slot = { type: 'foundation_sq', x, z, yaw: 0 };
        const v = B.validate(slot);
        if (v.ok === false && v.reason === 'requires Tool Cupboard authorization') slots.push({ x, z, d: +d.toFixed(1) });
      }
      rec.authorized = [aId];
      const clean = [];
      for (const s of slots) { const v = B.validate({ type: 'foundation_sq', x: s.x, z: s.z, yaw: 0 }); if (v.ok) clean.push(s); }
      rec.authorized = orig;
      return { candidates: slots.slice(0, 10), clean: clean.slice(0, 6), restoredAuth: rec.authorized.slice() };
    }, { f1, f2, aId });
    gateCand = gateScan.clean[0] || gateScan.candidates[0] || null;
    let gateA = null;
    if (gateCand) {
      gateA = await ev(A, ({ cand, f1 }) => {
        const I = __island, B = I.build;
        const before = { pieces: B.pieces.length, wood: window.__pb.cnt('wood') };
        const v = B.validate({ type: 'foundation_sq', x: cand.x, z: cand.z, yaw: 0 });
        const r = B.placeAt('foundation_sq', { type: 'foundation_sq', x: cand.x, z: cand.z, yaw: 0 });
        return { v: { ok: v.ok, reason: v.reason }, r: { ok: r.ok, reason: r.reason || null }, before, after: { pieces: B.pieces.length, wood: window.__pb.cnt('wood') }, dist: +Math.hypot(cand.x - f1.x, cand.z - f1.z).toFixed(1) };
      }, { cand: gateCand, f1 });
    }
    check('after Clear, A is unauthorized inside the 30 m radius: build.validate + build.placeAt for a clean new foundation (6-14 m from C1) inside the radius are refused with reason \'requires Tool Cupboard authorization\', no piece added, no wood charged',
      !!gateCand && gateScan.restoredAuth.length === 0 && !!gateA && gateA.v.ok === false && gateA.v.reason === 'requires Tool Cupboard authorization' && gateA.r.ok === false && gateA.r.reason === 'requires Tool Cupboard authorization' &&
      gateA.before.pieces === gateA.after.pieces && gateA.before.wood === gateA.after.wood && gateA.dist >= 6 && gateA.dist <= 14, { gateCand, gateScan, gateA });

    // Unauthorized hammer pickup of an owned bag inside the radius: A aims at G2 (on F1) with hammer.
    await front(A);
    const hammerHotA = await ev(A, () => window.__pb.hotbarFor('hammer'));
    await ev(A, (hot) => { __island.inventory.setLocked(true); __island.inventory.selectHotbar(hot); document.getElementById('overlay').style.display = 'none'; }, hammerHotA);
    await sleep(220);
    const g2StandA = g2 ? [g2.x, f1.z + 2.4] : null;
    const g2AimHammer = g2uid ? await ev(A, ({ uid, stand }) => window.__pb.aimUid(uid, stand[0], stand[1], 'bag', 0.14, 'hammer'), { uid: g2uid, stand: g2StandA }) : { ok: false };
    const preTarget = await ev(A, () => __island.pickup.target());
    const chatLenBeforeUnauthPick = await ev(A, () => __island.multiplayer.chat.messages.length);
    const swUnauth = await swingAt(A, g2uid, g2StandA, 'bag', 0.14);
    await sleep(650);
    const unauthPick = await ev(A, ({ uid }) => {
      const I = __island; const rec = I.bags.all.find((b) => __pb.uidOf(b) === uid);
      return { exists: !!rec, owner: rec && rec.owner, target: I.pickup.target(), lastReject: I.pickup.lastReject, chat: I.multiplayer.chat.messages.slice(-4).map((m) => m.text) };
    }, { uid: g2uid });
    await rawOp(A, 'deploy:pickup', { uid: g2uid });
    await sleep(450);
    const unauthPickSrv = await ev(A, ({ uid }) => { const I = __island; const rec = I.bags.all.find((b) => __pb.uidOf(b) === uid); return { exists: !!rec, lastReject: I.pickup.lastReject, chat: I.multiplayer.chat.messages.slice(-4).map((m) => m.text), inv: window.__pb.cnt('sleeping_bag') }; }, { uid: g2uid });
    check("unauthorized hammer pickup of A's own bag G2 inside the radius: real LMB swing is refused locally with the cupboard notice, lastReject=cupboard_unauthorized, record stays; raw server deploy:pickup is rejected by the server too (pickup rejected chat) and nothing is removed",
      g2AimHammer.ok && !!preTarget && preTarget.uid === g2uid && preTarget.own === true && preTarget.pickable === false && preTarget.reason === 'cupboard_unauthorized' &&
      unauthPick.exists === true && unauthPick.owner === aId && unauthPick.lastReject && unauthPick.lastReject.reason === 'cupboard_unauthorized' && unauthPick.chat.some((t) => t === 'You are not authorized to build in this Tool Cupboard area.') &&
      unauthPickSrv.exists === true && unauthPickSrv.lastReject && unauthPickSrv.lastReject.reason === 'cupboard_unauthorized' && unauthPickSrv.chat.some((t) => /Pickup rejected: cupboard unauthorized/.test(t)) && unauthPickSrv.inv === 0,
      { g2AimHammer, preTarget, unauthPick, unauthPickSrv });

    // ==================== 11. B unauthorized: client refusal, allowed open, stale-auth server rollback ====
    await front(B);
    await ev(B, () => { __island.inventory.setLocked(true); document.getElementById('overlay').style.display = 'none'; });
    await sleep(200);
    // B's local rec is unauthorized [] -> client gate refuses foundation + chest before any op is sent.
    const bGate = gateCand ? await ev(B, ({ cand }) => {
      const I = __island, B = I.build;
      const before = { pieces: B.pieces.length, wood: window.__pb.cnt('wood'), chests: I.deploy.chests.length, chestInv: window.__pb.cnt('chest'), auth: I.cupboards.all[0].authorized.slice() };
      const v = B.validate({ type: 'foundation_sq', x: cand.x, z: cand.z, yaw: 0 });
      const r = B.placeAt('foundation_sq', { type: 'foundation_sq', x: cand.x, z: cand.z, yaw: 0 });
      // aim a chest at F1's free south-west corner from the south
      const hot = window.__pb.hotbarFor('chest'); I.inventory.selectHotbar(hot);
      return { v: { ok: v.ok, reason: v.reason }, r: { ok: r.ok, reason: r.reason || null }, before, after: { pieces: B.pieces.length, wood: window.__pb.cnt('wood') } };
    }, { cand: gateCand }) : null;
    const bChestUnauth = await ev(B, async ({ f1, f2 }) => {
      const I = __island;
      let spot = null;
      for (const [ox, oz] of [[0.72, -0.9], [0.85, -0.95], [0.55, -0.95], [0.8, -0.8], [0.65, -1.0], [0.6, -0.85]]) {
        const sx = f1.x + ox, sz = f1.z + oz;
        const stand = [sx, f1.z + 2.8];
        I.inventory.selectHotbar(window.__pb.hotbarFor('chest'));
        await window.__pb.aimAt(sx, f1.top + 0.02, sz, stand[0], stand[1], 260);
        const pv = I.deploy.preview;
        if (pv && pv.type === 'chest') { spot = { ox, oz, sx, sz, stand, pv }; break; }
      }
      if (!spot) return { error: 'no_preview' };
      const before = { chests: I.deploy.chests.length, inv: window.__pb.cnt('chest') };
      const ok = I.deploy.place();
      const pv = I.deploy.preview;
      return { spot: { ox: spot.ox, oz: spot.oz, sx: +spot.sx.toFixed(2), sz: +spot.sz.toFixed(2), stand: spot.stand }, pv: pv && { type: pv.type, valid: !!pv.valid, reason: pv.reason || null }, ghost: I.deploy.ghostVisible, ok, before, after: { chests: I.deploy.chests.length, inv: window.__pb.cnt('chest') }, auth: I.cupboards.all[0].authorized.slice() };
    }, { f1, f2 });
    check("B (unauthorized) inside A's cupboard radius: build.validate/build.placeAt are refused with 'requires Tool Cupboard authorization' (no piece, no wood charge), and a real chest aim shows an invalid 'requires Tool Cupboard authorization' preview so deploy.place() is false, no record and no chest consumed",
      !!bGate && bGate.v.ok === false && bGate.v.reason === 'requires Tool Cupboard authorization' && bGate.r.ok === false && bGate.r.reason === 'requires Tool Cupboard authorization' && bGate.before.pieces === bGate.after.pieces && bGate.before.wood === bGate.after.wood &&
      !!bChestUnauth && bChestUnauth.pv && bChestUnauth.pv.type === 'chest' && bChestUnauth.pv.valid === false && bChestUnauth.pv.reason === 'requires Tool Cupboard authorization' && bChestUnauth.ghost === true && bChestUnauth.ok === false &&
      bChestUnauth.before.chests === bChestUnauth.after.chests && bChestUnauth.before.inv === 1 && bChestUnauth.after.inv === 1 && bChestUnauth.auth.length === 0, { bGate, bChestUnauth });

    // B may still open A's chest inside the radius (allowed use).
    if (chestX) {
      const bOpenAim = await ev(B, ({ uid, f2 }) => window.__pb.aimUid(uid, +((__island.deploy.chests.find((c) => c.netUid === uid) || {}).x || f2.x), f2.z + 2.2, 'chest', 0.42, 'chest'), { uid: chestX.uid, f2 });
      await front(B);
      await B.page.keyboard.down('KeyE'); await sleep(60); await B.page.keyboard.up('KeyE');
      const bChestOpened = await waitFor(B.page, () => __island.deploy.chestOpen === true, null, 2500);
      await sleep(250);
      const bChestOpenInfo = await ev(B, (xid) => ({ open: __island.deploy.chestOpen, openId: __island.deploy.openChestId, wantId: xid, chestAria: document.getElementById('chest-ui') ? document.getElementById('chest-ui').getAttribute('aria-hidden') : null, domOpen: document.getElementById('chest-ui') ? document.getElementById('chest-ui').classList.contains('open') : null, locked: null }), chestX.id);
      await sleep(180);
      await B.page.keyboard.down('KeyE'); await sleep(60); await B.page.keyboard.up('KeyE');
      await sleep(280);
      const bChestClosed = await ev(B, () => ({ open: __island.deploy.chestOpen, openId: __island.deploy.openChestId }));
      check("allowed action inside the unauthorized radius: B (not authorized) can aim at A's chest X on F2 and open it with a real E tap (chestOpen, openChestId=X), then close it with E — use is not gated",
        bOpenAim.ok && bChestOpened && bChestOpenInfo.open === true && bChestOpenInfo.openId === chestX.id && bChestOpenInfo.wantId === chestX.id && bChestClosed.open === false && bChestClosed.openId === null,
        { bOpenAim, bChestOpened, bChestOpenInfo, bChestClosed });
      await sleep(150);
      await ev(B, () => { __island.inventory.setLocked(true); });
    }

    // --- stale-auth server rejection + client rollback/refund for DEPLOY (chest) ---
    const bChestStale = await ev(B, async ({ f1, bId }) => {
      const I = __island, rec = I.cupboards.all[0];
      const ownChests = () => I.deploy.chests.filter((c) => (c.netOwner || c.owner) === I.multiplayer.id).length;
      const before = { chests: I.deploy.chests.length, ownChests: ownChests(), inv: window.__pb.cnt('chest'), auth: rec.authorized.slice() };
      rec.authorized = [bId]; // simulate a stale client view: server still has []
      let spot = null;
      for (const [ox, oz] of [[0.72, -0.9], [0.85, -0.95], [0.55, -0.95], [0.8, -0.8], [0.65, -1.0], [0.6, -0.85], [0.75, -1.05]]) {
        const sx = f1.x + ox, sz = f1.z + oz;
        const stand = [sx, f1.z + 2.8];
        I.inventory.selectHotbar(window.__pb.hotbarFor('chest'));
        await window.__pb.aimAt(sx, f1.top + 0.02, sz, stand[0], stand[1], 260);
        const pv = I.deploy.preview;
        if (pv && pv.type === 'chest' && pv.valid) { spot = { ox, oz, sx, sz, stand, pv }; break; }
      }
      if (!spot) { rec.authorized = before.auth; return { error: 'no_valid_preview', before }; }
      const pv = I.deploy.preview;
      const pvInfo = { x: +pv.x.toFixed(2), z: +pv.z.toFixed(2), yaw: +pv.yaw.toFixed(2), valid: !!pv.valid, reason: pv.reason || null };
      const placedOk = I.deploy.place(); // optimistic local record + op; server will reject
      const mid = { chests: I.deploy.chests.length, ownChests: ownChests(), inv: window.__pb.cnt('chest') };
      // wait for the server rejection + rollback
      let waited = 0;
      while (waited < 6000 && !(I.multiplayer.stats.lastDeployReject && I.multiplayer.stats.lastDeployReject.reason === 'cupboard_unauthorized' && I.deploy.chests.length === before.chests)) {
        await new Promise((r) => setTimeout(r, 80)); waited += 80;
      }
      const after = { chests: I.deploy.chests.length, ownChests: ownChests(), inv: window.__pb.cnt('chest'), reject: I.multiplayer.stats.lastDeployReject ? { ...I.multiplayer.stats.lastDeployReject } : null, chat: I.multiplayer.chat.messages.slice(-4).map((m) => m.text), waited };
      rec.authorized = before.auth;
      return { before, pvInfo, placedOk, mid, after, spot: { ox: spot.ox, oz: spot.oz } };
    }, { f1, bId });
    await sleep(350);
    const bChestStaleCheck = await ev(A, () => ({ chests: __island.deploy.chests.length, cupAuth: __island.cupboards.all[0].authorized.slice(), cupCount: __island.cupboards.all.length }));
    check("stale-auth chest placement by B (client thinks authorized, server list empty): deploy.place() is optimistic, then the server's deploy:rejected (cupboard_unauthorized) makes the client remove the record, return the chest item (count 1 -> 0 -> 1) and show 'Your item was returned.' feedback; A's world is unchanged",
      !!bChestStale && bChestStale.before && bChestStale.before.ownChests === 0 && bChestStale.before.inv === 1 && bChestStale.pvInfo && bChestStale.pvInfo.valid === true && bChestStale.placedOk === true &&
      bChestStale.mid.ownChests === 1 && bChestStale.mid.inv === 0 && bChestStale.after.ownChests === 0 && bChestStale.after.chests === bChestStale.before.chests && bChestStale.after.inv === 1 &&
      bChestStale.after.reject && bChestStale.after.reject.reason === 'cupboard_unauthorized' && bChestStale.after.chat.some((t) => t === 'Placement rejected: cupboard unauthorized. Your item was returned.') &&
      bChestStaleCheck.chests === 2 && bChestStaleCheck.cupAuth.length === 0, { bChestStale, bChestStaleCheck });

    // --- stale-auth server rejection + client rollback for BUILD (foundation) ---
    const bBuildStale = gateCand ? await ev(B, async ({ cand, f1, bId }) => {
      const I = __island, B = I.build, rec = I.cupboards.all[0];
      const orig = rec.authorized.slice();
      const before = { pieces: B.pieces.length, wood: window.__pb.cnt('wood'), auth: orig.slice() };
      rec.authorized = [bId];
      const v = B.validate({ type: 'foundation_sq', x: cand.x, z: cand.z, yaw: 0 });
      const r = B.placeAt('foundation_sq', { type: 'foundation_sq', x: cand.x, z: cand.z, yaw: 0 });
      const mid = { pieces: B.pieces.length, wood: window.__pb.cnt('wood') };
      let waited = 0;
      while (waited < 6000 && !(I.multiplayer.stats.lastBuildReject && I.multiplayer.stats.lastBuildReject.reason === 'cupboard_unauthorized' && B.pieces.length === before.pieces)) {
        await new Promise((res) => setTimeout(res, 80)); waited += 80;
      }
      const after = { pieces: B.pieces.length, wood: window.__pb.cnt('wood'), reject: I.multiplayer.stats.lastBuildReject ? { ...I.multiplayer.stats.lastBuildReject } : null, chat: I.multiplayer.chat.messages.slice(-4).map((m) => m.text), waited };
      rec.authorized = orig;
      return { before, v: { ok: v.ok, reason: v.reason || null }, r: { ok: r.ok, reason: r.reason || null }, mid, after };
    }, { cand: gateCand, f1, bId }) : null;
    await sleep(300);
    const bBuildStaleA = await ev(A, () => ({ pieces: __island.build.pieces.length, cupAuth: __island.cupboards.all[0].authorized.slice() }));
    check("stale-auth foundation placement by B: build.placeAt is optimistic (local piece appears), the server's build:rejected (cupboard_unauthorized) rollback removes it, wood stays 600 (no charge), and chat reports 'Placement rejected: cupboard unauthorized. No resources were charged.'",
      !!bBuildStale && bBuildStale.before.pieces === 2 && bBuildStale.before.wood === 600 && bBuildStale.v.ok === true && bBuildStale.r.ok === true &&
      bBuildStale.mid.pieces === 3 && bBuildStale.after.pieces === 2 && bBuildStale.after.wood === 600 &&
      bBuildStale.after.reject && bBuildStale.after.reject.reason === 'cupboard_unauthorized' && bBuildStale.after.chat.some((t) => t === 'Placement rejected: cupboard unauthorized. No resources were charged.') &&
      bBuildStaleA.pieces === 2 && bBuildStaleA.cupAuth.length === 0, { bBuildStale, bBuildStaleA });

    // ==================== 12. re-authorize A; build allowed; Hammer pickup ============
    // Aim at C1 & tap to authorize again.
    await front(A);
    await ev(A, () => { __island.inventory.setLocked(true); document.getElementById('overlay').style.display = 'none'; });
    await sleep(200);
    const aimCup2 = cupUid ? await ev(A, ({ uid, stand }) => window.__pb.aimUid(uid, stand[0], stand[1], 'cupboard', 0.9, 'under'), { uid: cupUid, stand: cupStand }) : { ok: false };
    await front(A);
    await A.page.keyboard.down('KeyE'); await sleep(55); await A.page.keyboard.up('KeyE');
    const reAuthA = await waitFor(A.page, (aId) => __island.cupboards.all.some((c) => c.authorized.length === 1 && c.authorized[0] === aId), aId, 4000);
    const reAuthB = await waitFor(B.page, (aId) => __island.cupboards.all.some((c) => c.authorized.length === 1 && c.authorized[0] === aId), aId, 4000);
    await sleep(300);
    // A authorized → place foundation at gateCand (allowed).
    const buildAllowed = gateCand ? await ev(A, ({ cand, f1, cupUid }) => {
      const I = __island, B = I.build;
      const before = { pieces: B.pieces.length, wood: window.__pb.cnt('wood') };
      const v = B.validate({ type: 'foundation_sq', x: cand.x, z: cand.z, yaw: 0 });
      const r = B.placeAt('foundation_sq', { type: 'foundation_sq', x: cand.x, z: cand.z, yaw: 0 });
      const piece = r.piece || null;
      return { v: { ok: v.ok, reason: v.reason || '' }, r: { ok: r.ok, reason: r.reason || '' }, before, after: { pieces: B.pieces.length, wood: window.__pb.cnt('wood') }, piece: piece ? { id: piece.id, x: piece.x, z: piece.z, top: piece.maxY, uid: piece.netUid || null } : null, isAuth: I.cupboards.isAuthorized(cupUid) };
    }, { cand: gateCand, f1, cupUid }) : null;
    const woodAfterBuild = await waitFor(A.page, () => window.__pb.cnt('wood') === 2800, null, 5000);
    const bSeesF3 = buildAllowed && buildAllowed.piece && buildAllowed.piece.uid ? await waitFor(B.page, (uid) => __island.build.pieces.some((p) => p.netUid === uid), buildAllowed.piece.uid, 6000) : false;
    check('re-authorizing A via E tap makes the previously gated foundation placement allowed: validate ok, build.placeAt adds a real piece, A wood 3000->2800 is charged, B sees it replicated',
      !!aimCup2.ok && reAuthA && reAuthB && !!buildAllowed && buildAllowed.isAuth === true && buildAllowed.v.ok === true && buildAllowed.r.ok === true &&
      buildAllowed.before.pieces === 2 && buildAllowed.after.pieces === 3 && buildAllowed.before.wood === 3000 && woodAfterBuild && !!buildAllowed.piece && bSeesF3,
      { aimCup2ok: aimCup2.ok, reAuthA, reAuthB, buildAllowed, woodAfterBuild, bSeesF3 });

    // ---- Hammer pickup: owned bag G1 (A authorized inside radius) ----
    await front(A);
    await ev(A, (hot) => { __island.inventory.setLocked(true); __island.inventory.selectHotbar(hot); document.getElementById('overlay').style.display = 'none'; }, hammerHotA);
    await sleep(220);
    const g1HammerAim = g1uid ? await ev(A, ({ uid, stand }) => window.__pb.aimUid(uid, stand[0], stand[1], 'bag', 0.14, 'hammer'), { uid: g1uid, stand: g1Stand }) : { ok: false };
    const g1Target = await ev(A, () => __island.pickup.target());
    check('A holds the Hammer and aims at owned bag G1: pickup.target() reports sleeping_bag, own=true, pickable=true (authorized inside the cupboard radius)',
      g1HammerAim.ok && !!g1Target && g1Target.uid === g1uid && g1Target.type === 'sleeping_bag' && g1Target.own === true && g1Target.pickable === true && g1Target.reason === null, { g1HammerAim, g1Target });
    const swG1 = await swingAt(A, g1uid, g1Stand, 'bag', 0.14);
    const bagPickedUp = await waitFor(A.page, (uid) => !__island.bags.all.some((b) => __pb.uidOf(b) === uid) && window.__pb.cnt('sleeping_bag') === 1, g1uid, 5000);
    const bagPickedUpB = await waitFor(B.page, (uid) => !__island.bags.all.some((b) => __pb.uidOf(b) === uid), g1uid, 5000);
    await sleep(500);
    const pickAfter = await ev(A, () => ({ remaining: __island.bags.all.map((b) => ({ uid: __pb.uidOf(b), owner: b.netOwner || b.owner, name: b.name })), inv: __island.inventory.slots.map((s, i) => s ? { i, id: s.id, count: s.count } : null).filter(Boolean), slotBag: __island.inventory.slots.findIndex((s) => s && s.id === 'sleeping_bag'), lastReject: __island.pickup.lastReject, vm: __island.vm, invSet: __island.multiplayer.stats.lastInventorySet ? { reason: __island.multiplayer.stats.lastInventorySet.reason, uid: __island.multiplayer.stats.lastInventorySet.uid } : null }));
    check('real left-click Hammer swing picks up owned bag G1: the server removes the record (A and B no longer list it), the sleeping_bag item is returned to A inventory once, no reject remains',
      g1HammerAim.ok && bagPickedUp && bagPickedUpB && pickAfter.inv.filter((s) => s.id === 'sleeping_bag').length === 1 && pickAfter.inv.find((s) => s.id === 'sleeping_bag').count === 1 &&
      pickAfter.slotBag >= 0 && pickAfter.slotBag < 24 && pickAfter.lastReject === null && !pickAfter.remaining.some((b) => b.uid === g1uid) && pickAfter.remaining.length === 4, pickAfter);

    // Redeploy the returned bag through the real inventory: Tab -> drag upper slot -> empty hotbar slot 28 -> Digit5 -> aim -> place.
    await front(A);
    await ev(A, () => { __island.inventory.setLocked(true); });
    await A.page.keyboard.press('Tab');
    const invOpened = await waitFor(A.page, () => __island.inventory.open === true, null, 2000);
    await sleep(350);
    const dragPts = await ev(A, () => {
      const I = __island, slots = I.inventory.slots;
      const bagSlot = slots.findIndex((s) => s && s.id === 'sleeping_bag');
      const emptyHot = [24, 25, 26, 27, 28, 29].find((i) => !slots[i] && i !== 26);
      if (bagSlot < 0 || emptyHot === undefined) return { bagSlot, emptyHot, slots: slots.map((s, i) => s ? { i, id: s.id, count: s.count } : null).filter(Boolean) };
      const src = document.querySelector('#inv-upper .slot[data-slot="' + bagSlot + '"]');
      const dst = document.querySelector('#hotbar .slot[data-slot="' + emptyHot + '"]');
      if (!src || !dst) return { bagSlot, emptyHot, error: 'missing_dom' };
      const a = src.getBoundingClientRect(), b = dst.getBoundingClientRect();
      return { bagSlot, emptyHot, hotbarIndex: emptyHot - 24, src: { x: a.left + a.width / 2, y: a.top + a.height / 2 }, dst: { x: b.left + b.width / 2, y: b.top + b.height / 2 } };
    });
    let moved = false, eq = null;
    if (dragPts.src && dragPts.dst) {
      await A.page.mouse.move(dragPts.src.x, dragPts.src.y); await sleep(80);
      await A.page.mouse.down({ button: 'left' }); await sleep(90);
      await A.page.mouse.move(dragPts.dst.x, dragPts.dst.y, { steps: 12 }); await sleep(120);
      await A.page.mouse.up({ button: 'left' }); await sleep(250);
      moved = await ev(A, (hot) => { const s = __island.inventory.slots[24 + hot]; return !!s && s.id === 'sleeping_bag' && s.count === 1; }, dragPts.hotbarIndex);
      await A.page.keyboard.press('Tab');
      await waitFor(A.page, () => __island.inventory.open === false, null, 2000);
      await sleep(350);
      await ev(A, () => { __island.inventory.setLocked(true); });
      await A.page.keyboard.press('Digit' + (dragPts.hotbarIndex + 1));
      await sleep(350);
      eq = await ev(A, () => ({ vm: __island.vm, held: __island.deploy.held(), selected: __island.inventory.selected }));
    }
    check('returned bag item can be moved from the upper inventory to an empty hotbar slot by a real mouse drag and equipped with its Digit key (vm/held sleeping_bag)',
      invOpened && !!dragPts && dragPts.bagSlot >= 0 && dragPts.emptyHot !== undefined && dragPts.src && dragPts.dst && moved && !!eq && eq.vm === 'sleeping_bag' && eq.held === 'sleeping_bag', { invOpened, dragPts, moved, eq });

    // Redeploy on ground: scan a valid candidate near F1 again (G1's old spot is free), aim, preview, place.
    const reScan = await ev(A, ({ f1, f2 }) => {
      const I = __island; const out = [];
      for (let r = 6; r <= 12 && out.length < 30; r += 1) for (let a = 0; a < 32; a++) {
        const ang = a * Math.PI / 16;
        const x = Math.round((f1.x + Math.cos(ang) * r) * 4) / 4, z = Math.round((f1.z + Math.sin(ang) * r) * 4) / 4;
        if (Math.abs(x - f2.x) < 3 && Math.abs(z - f2.z) < 3) continue;
        if (Math.abs(x - f1.x) <= 1.8 && Math.abs(z - f1.z) <= 1.8) continue;
        const c = I.deployExtras.groundCandidateAt(x, z, Math.atan2(x - f1.x, z - f1.z), 0);
        if (c && c.valid) out.push({ x, z, base: +c.base.toFixed(3), r: +r.toFixed(1) });
      }
      out.sort((p, q) => p.r - q.r);
      return out;
    }, { f1, f2 });
    const rec = reScan[0];
    let redeploy = null;
    if (rec) {
      redeploy = await ev(A, async ({ c, dx, dz }) => {
        const I = __island;
        const len = Math.hypot(dx, dz) || 1, ux = dx / len, uz = dz / len;
        const stand = [c.x + ux * 2.5, c.z + uz * 2.5];
        I.warp(stand[0], stand[1]); I.player.vel.set(0, 0, 0); I.tick(0.001);
        await window.__pb.sleep(300);
        const e = I.camera.position;
        I.setYaw(Math.atan2(-(c.x - e.x), -(c.z - e.z))); I.setPitch(Math.atan2(c.base + 0.03 - e.y, Math.hypot(c.x - e.x, c.z - e.z)));
        await window.__pb.sleep(320); I.deploy.update(0);
        const pv = I.deploy.preview;
        const before = window.__pb.cnt('sleeping_bag');
        const ok = !!(pv && pv.valid && pv.type === 'sleeping_bag' && I.deploy.place());
        const r = I.deploy.placed.filter((q) => q.type === 'sleeping_bag').slice(-1)[0];
        const info = window.__pb.bagRec(r);
        return { stand, pv: pv && { type: pv.type, valid: !!pv.valid, reason: pv.reason || null, x: +pv.x.toFixed(3), z: +pv.z.toFixed(3), base: +pv.base.toFixed(3), supportType: pv.supportType }, before, after: window.__pb.cnt('sleeping_bag'), ok, rec: info, uid: r ? window.__pb.uidOf(r) : null };
      }, { c: rec, dx: rec.x - f1.x, dz: rec.z - f1.z });
    }
    await sleep(600);
    const bSeesNewBag = redeploy && redeploy.uid ? await waitFor(B.page, (uid) => __island.bags.all.some((b) => __pb.uidOf(b) === uid), redeploy.uid, 6000) : false;
    const newBagUid = redeploy && redeploy.uid ? redeploy.uid : '';
    check('the returned bag can be redeployed: preview is valid on clear ground near F1, deploy.place() consumes the returned item and creates a new owned bag record which B sees replicated',
      !!rec && !!redeploy && redeploy.pv && redeploy.pv.valid && redeploy.pv.supportType === 'ground' && redeploy.before === 1 && redeploy.ok === true && redeploy.after === 0 && !!redeploy.rec && redeploy.rec.owner === aId && redeploy.rec.name === 'Sleeping Bag' && redeploy.rec.cooldownUntil === 0 && bSeesNewBag && redeploy.rec.uid !== g1uid,
      { reScan: reScan.slice(0, 4), redeploy, bSeesNewBag });

    // ---- Hammer pickup: empty chest X returns a chest ----
    // Re-equip the Hammer after redeploying the returned bag (it was selected
    // when the bag was placed, and a swing needs vmId === 'hammer').
    await front(A);
    await ev(A, (hot) => { __island.inventory.selectHotbar(hot); __island.inventory.setLocked(true); }, hammerHotA);
    await sleep(250);
    if (chestX) {
      await front(A);
      const chestXStand = [chestX.x, f2.z + 2.2];
      const cxAim = await ev(A, ({ uid, stand }) => window.__pb.aimUid(uid, stand[0], stand[1], 'chest', 0.42, 'hammer'), { uid: chestX.uid, stand: chestXStand });
      const cxTarget = await ev(A, () => __island.pickup.target());
      const chestInvBefore = await ev(A, () => window.__pb.cnt('chest'));
      const swCx = await swingAt(A, chestX.uid, chestXStand, 'chest', 0.42);
      const chestPicked = await waitFor(A.page, (uid) => !__island.deploy.chests.some((c) => c.netUid === uid) && window.__pb.cnt('chest') === 1, chestX.uid, 5000);
      const chestPickedB = await waitFor(B.page, (uid) => !__island.deploy.chests.some((c) => c.netUid === uid), chestX.uid, 5000);
      await sleep(500);
      const chestAfter = await ev(A, () => ({ chests: __island.deploy.chests.map((c) => ({ uid: c.netUid || null, type: c.type, x: c.x, z: c.z })), inv: __island.inventory.slots.map((s, i) => s ? { i, id: s.id, count: s.count } : null).filter(Boolean), lastReject: __island.pickup.lastReject }));
      check('real Hammer swing on the EMPTY chest X picks it up: record removed on A and B, one chest item returned to A inventory (0->1), no reject',
        cxAim.ok && !!cxTarget && cxTarget.uid === chestX.uid && cxTarget.type === 'chest' && cxTarget.own === true && cxTarget.pickable === true && chestInvBefore === 0 &&
        chestPicked && chestPickedB && chestAfter.inv.filter((s) => s.id === 'chest').length === 1 && chestAfter.inv.find((s) => s.id === 'chest').count === 1 && chestAfter.lastReject === null &&
        !chestAfter.chests.some((c) => c.uid === chestX.uid) && chestAfter.chests.some((c) => c.uid === chestY.uid), { cxAim, cxTarget, chestInvBefore, chestPicked, chestPickedB, chestAfter });
    }

    // ---- Hammer pickup: chest Y with contents refused (local precheck + server reject) ----
    if (chestY) {
      await front(A);
      const chestYStand = [chestY.x, f2.z - 2.2];
      const cyAim = await ev(A, ({ uid, stand }) => window.__pb.aimUid(uid, stand[0], stand[1], 'chest', 0.42, 'hammer'), { uid: chestY.uid, stand: chestYStand });
      const cyTarget = await ev(A, () => __island.pickup.target());
      const swCy = await swingAt(A, chestY.uid, chestYStand, 'chest', 0.42);
      await sleep(650);
      const cyRefused = await ev(A, ({ uid }) => {
        const I = __island, c = I.deploy.chests.find((q) => q.netUid === uid);
        return { exists: !!c, items: c && c.items ? c.items.filter(Boolean).map((s) => ({ id: s.id, count: s.count })) : null, lastReject: I.pickup.lastReject, chat: I.multiplayer.chat.messages.slice(-4).map((m) => m.text), inv: window.__pb.cnt('chest') };
      }, { uid: chestY.uid });
      await rawOp(A, 'deploy:pickup', { uid: chestY.uid });
      await sleep(500);
      const cySrv = await ev(A, ({ uid }) => { const I = __island, c = I.deploy.chests.find((q) => q.netUid === uid); return { exists: !!c, items: c && c.items ? c.items.filter(Boolean).map((s) => ({ id: s.id, count: s.count })) : null, lastReject: I.pickup.lastReject, chat: I.multiplayer.chat.messages.slice(-5).map((m) => m.text), inv: window.__pb.cnt('chest') }; }, { uid: chestY.uid });
      check("Hammer on a chest WITH contents is refused: real swing shows 'Empty the container before picking it up.' + lastReject container_has_contents, the record and its 5 stone stay; raw server deploy:pickup adds the exact chat 'Pickup rejected: container has contents.' and keeps the record",
        cyAim.ok && !!cyTarget && cyTarget.uid === chestY.uid && cyTarget.type === 'chest' && cyTarget.pickable === false && cyTarget.reason === 'container_has_contents' &&
        cyRefused.exists === true && !!cyRefused.items && cyRefused.items.length === 1 && cyRefused.items[0].id === 'stone' && cyRefused.items[0].count === 5 &&
        cyRefused.lastReject && cyRefused.lastReject.reason === 'container_has_contents' && cyRefused.chat.some((t) => t === 'Empty the container before picking it up.') && cyRefused.inv === 1 &&
        cySrv.exists === true && cySrv.lastReject && cySrv.lastReject.reason === 'container_has_contents' && cySrv.chat.some((t) => t === 'Pickup rejected: container has contents.') && cySrv.inv === 1,
        { cyAim, cyTarget, cyRefused, cySrv });
    }

    // ---- Hammer pickup: Tool Cupboard refused (never pickable), real swing + raw server ----
    {
      await front(A);
      await ev(A, (hot) => { __island.inventory.setLocked(true); __island.inventory.selectHotbar(hot); }, hammerHotA);
      await sleep(200);
      const cupAimH = cupUid ? await ev(A, ({ uid, stand }) => window.__pb.aimUid(uid, stand[0], stand[1], 'cupboard', 0.9, 'hammer'), { uid: cupUid, stand: cupStand }) : { ok: false };
      const cupTarget = await ev(A, () => __island.pickup.target());
      const chatN = await ev(A, () => __island.multiplayer.chat.messages.length);
      const swCup = await swingAt(A, cupUid, cupStand, 'cupboard', 0.9);
      await sleep(650);
      const cupRefused = await ev(A, ({ uid }) => {
        const I = __island, c = I.cupboards.all.find((q) => __pb.uidOf(q) === uid);
        return { exists: !!c, authorized: c && c.authorized.slice(), lastReject: I.pickup.lastReject, chat: I.multiplayer.chat.messages.slice(-4).map((m) => m.text), invCup: window.__pb.cnt('tool_cupboard') };
      }, { uid: cupUid });
      await rawOp(A, 'deploy:pickup', { uid: cupUid });
      await sleep(500);
      const cupSrv = await ev(A, ({ uid }) => { const I = __island, c = I.cupboards.all.find((q) => __pb.uidOf(q) === uid); return { exists: !!c, lastReject: I.pickup.lastReject, chat: I.multiplayer.chat.messages.slice(-5).map((m) => m.text), invCup: window.__pb.cnt('tool_cupboard') }; }, { uid: cupUid });
      check("Hammer on the Tool Cupboard: pickup.target() reports not_pickable; the real swing shows exact notice 'The Tool Cupboard cannot be picked up.' and the cupboard stays; raw server deploy:pickup is rejected not_pickable and still keeps the record (never pickable)",
        cupAimH.ok && !!cupTarget && cupTarget.uid === cupUid && cupTarget.type === 'tool_cupboard' && cupTarget.own === true && cupTarget.pickable === false && cupTarget.reason === 'not_pickable' && cupTarget.message === 'The Tool Cupboard cannot be picked up.' &&
        cupRefused.exists === true && cupRefused.authorized.length === 1 && cupRefused.lastReject && cupRefused.lastReject.reason === 'not_pickable' && cupRefused.chat.some((t) => t === 'The Tool Cupboard cannot be picked up.') && cupRefused.invCup === 1 &&
        cupSrv.exists === true && cupSrv.lastReject && cupSrv.lastReject.reason === 'not_pickable' && cupSrv.chat.some((t) => t === 'Pickup rejected: not pickable.') && cupSrv.invCup === 1,
        { cupAimH, cupTarget, cupRefused, cupSrv });
    }

    // ---- Hammer pickup: non-owner B with a Hammer cannot pick up A's bag G2 ----
    {
      await front(B);
      await ev(B, () => { __island.inventory.setLocked(true); document.getElementById('overlay').style.display = 'none'; });
      await sleep(150);
      const bHammerHot = await ev(B, () => window.__pb.hotbarFor('hammer'));
      await ev(B, (hot) => { __island.inventory.selectHotbar(hot); }, bHammerHot);
      await sleep(200);
      const bG2Hammer = await ev(B, ({ uid, stand }) => window.__pb.aimUid(uid, stand[0], stand[1], 'bag', 0.14, 'hammer'), { uid: g2uid, stand: g2Stand });
      const bTarget = await ev(B, () => __island.pickup.target());
      const swB = await swingAt(B, g2uid, g2Stand, 'bag', 0.14);
      await sleep(650);
      const bRefused = await ev(B, ({ uid }) => {
        const I = __island, c = I.bags.all.find((b) => __pb.uidOf(b) === uid);
        return { exists: !!c, owner: c && c.owner, lastReject: I.pickup.lastReject, chat: I.multiplayer.chat.messages.slice(-4).map((m) => m.text), invBag: window.__pb.cnt('sleeping_bag') };
      }, { uid: g2uid });
      await rawOp(B, 'deploy:pickup', { uid: g2uid });
      await sleep(500);
      const bSrv = await ev(B, ({ uid }) => { const I = __island, c = I.bags.all.find((b) => __pb.uidOf(b) === uid); return { exists: !!c, lastReject: I.pickup.lastReject, chat: I.multiplayer.chat.messages.slice(-5).map((m) => m.text) }; }, { uid: g2uid });
      const aStill = await ev(A, ({ uid }) => { const c = __island.bags.all.find((b) => __pb.uidOf(b) === uid); return { exists: !!c, owner: c && (c.netOwner || c.owner), name: c && c.name }; }, { uid: g2uid });
      check("non-owner B with a Hammer aims at A's bag G2: pickup.target() own=false/pickable=false/not_owner; real swing notice 'You can only pick up your own deployables.', record stays; raw server deploy:pickup is rejected not_owner with 'Pickup rejected: not_owner.' and the bag belongs to A still",
        bG2Hammer.ok && !!bTarget && bTarget.uid === g2uid && bTarget.type === 'sleeping_bag' && bTarget.own === false && bTarget.pickable === false && bTarget.reason === 'not_owner' &&
        bRefused.exists === true && bRefused.owner === aId && bRefused.lastReject && bRefused.lastReject.reason === 'not_owner' && bRefused.chat.some((t) => t === 'You can only pick up your own deployables.') && bRefused.invBag === 0 &&
        bSrv.exists === true && bSrv.lastReject && bSrv.lastReject.reason === 'not_owner' && bSrv.chat.some((t) => t === 'Pickup rejected: not owner.') &&
        aStill.exists === true && aStill.owner === aId && aStill.name === 'Base Cot', { bG2Hammer, bTarget, bRefused, bSrv, aStill });
    }

    // ==================== 13. persistence after A reload ====================
    const preReload = await ev(A, ({ newBagUid, g2uid, g3uid, g4uid, b0uid, cupUid, aId }) => {
      const I = __island; const g = (u) => I.bags.all.find((b) => __pb.uidOf(b) === u);
      const o = (b) => b && (b.netOwner || b.owner);
      return { owned: I.bags.owned.map((b) => __pb.uidOf(b)).sort(), newBag: g(newBagUid) && { uid: newBagUid, name: g(newBagUid).name, owner: o(g(newBagUid)), cooldownUntil: g(newBagUid).cooldownUntil }, g2: g(g2uid) && { name: g(g2uid).name, owner: o(g(g2uid)), cooldownUntil: g(g2uid).cooldownUntil }, g3: g(g3uid) && { name: g(g3uid).name, owner: o(g(g3uid)), cooldownUntil: g(g3uid).cooldownUntil }, g4: g(g4uid) && { name: g(g4uid).name, owner: o(g(g4uid)), cooldownUntil: g(g4uid).cooldownUntil }, cup: I.cupboards.all[0] && { owner: I.cupboards.all[0].owner, authorized: I.cupboards.all[0].authorized.slice(), x: +I.cupboards.all[0].x.toFixed(2), z: +I.cupboards.all[0].z.toFixed(2) }, builds: I.build.pieces.length, chests: I.deploy.chests.length, token: I.multiplayer.playerToken, id: I.multiplayer.id }; },
      { newBagUid, g2uid, g3uid, g4uid, b0uid, cupUid, aId });
    await front(A);
    await A.page.reload({ waitUntil: 'domcontentloaded', timeout: 180000 });
    await A.page.waitForFunction('window.__island && window.__island.multiplayer && window.__island.multiplayer.online === true', { timeout: 90000 });
    await sleep(700);
    await installHelpers(A);
    await front(A, 250);
    const loaded = await waitFor(A.page, ({ n }) => __island.bags.all.length >= n && __island.cupboards.all.length >= 1 && __island.build.pieces.length >= 3 && __island.deploy.chests.length >= 1, { n: preReload.owned.length + 2 }, 9000);
    await sleep(450);
    const postReload = await ev(A, ({ newBagUid, g2uid, g3uid, g4uid, b0uid, cupUid, aId }) => {
      const I = __island; const g = (u) => I.bags.all.find((b) => __pb.uidOf(b) === u);
      const o = (b) => b && (b.netOwner || b.owner);
      return { loaded: true, name: I.multiplayer.name, id: I.multiplayer.id, token: I.multiplayer.playerToken,
        owned: I.bags.owned.map((b) => __pb.uidOf(b)).sort(), all: I.bags.all.map((b) => ({ uid: __pb.uidOf(b), name: b.name, owner: o(b), cooldownUntil: b.cooldownUntil })),
        newBag: g(newBagUid) && { name: g(newBagUid).name, owner: o(g(newBagUid)), cooldownUntil: g(newBagUid).cooldownUntil },
        g2: g(g2uid) && { name: g(g2uid).name, owner: o(g(g2uid)), cooldownUntil: g(g2uid).cooldownUntil },
        g3: g(g3uid) && { name: g(g3uid).name, owner: o(g(g3uid)), cooldownUntil: g(g3uid).cooldownUntil },
        g4: g(g4uid) && { name: g(g4uid).name, owner: o(g(g4uid)), cooldownUntil: g(g4uid).cooldownUntil },
        b0: g(b0uid) && { name: g(b0uid).name, owner: o(g(b0uid)) },
        cup: I.cupboards.all[0] && { uid: __pb.uidOf(I.cupboards.all[0]), owner: I.cupboards.all[0].owner, authorized: I.cupboards.all[0].authorized.slice(), isAuth: I.cupboards.isAuthorized(cupUid), x: +I.cupboards.all[0].x.toFixed(2), z: +I.cupboards.all[0].z.toFixed(2), colliderActive: I.cupboards.all[0].colliderActive },
        builds: I.build.pieces.length, chests: I.deploy.chests.map((c) => ({ uid: c.netUid, type: c.type })) };
    }, { newBagUid, g2uid, g3uid, g4uid, b0uid, cupUid, aId });
    const bAfterReload = await ev(B, ({ newBagUid, g2uid, g3uid }) => { const I = __island; const g = (u) => I.bags.all.find((b) => __pb.uidOf(b) === u); const o = (b) => b && (b.netOwner || b.owner); return { all: I.bags.all.length, owned: I.bags.owned.map((b) => __pb.uidOf(b)).sort(), newBag: !!g(newBagUid), g2: !!g(g2uid) && o(g(g2uid)), g3: !!g(g3uid) && o(g(g3uid)), cupAuth: I.cupboards.all[0] && I.cupboards.all[0].authorized.slice() }; }, { newBagUid, g2uid, g3uid });
    check('page reload of A (same token) restores identity, owned cupboard still owned+authorized [A] with an active collider, 3 A-owned bags (new bag, Base Cot, Far Ridge) and B-owned G3/Bob Base — no duplicate/lost records',
      loaded && postReload.token === preReload.token && postReload.id === aId && postReload.name === 'Alice' &&
      !!postReload.cup && postReload.cup.owner === aId && postReload.cup.authorized.length === 1 && postReload.cup.authorized[0] === aId && postReload.cup.isAuth === true && postReload.cup.colliderActive === true &&
      postReload.owned.length === 3 && postReload.owned.includes(newBagUid) && postReload.owned.includes(g2uid) && postReload.owned.includes(g4uid) && !postReload.owned.includes(g3uid) &&
      postReload.newBag && postReload.newBag.owner === aId && postReload.g2 && postReload.g2.name === 'Base Cot' && postReload.g2.owner === aId && postReload.g2.cooldownUntil === preReload.g2.cooldownUntil &&
      postReload.g4 && postReload.g4.name === 'Far Ridge' && postReload.g4.owner === aId && postReload.g4.cooldownUntil === 0 &&
      postReload.g3 && postReload.g3.name === 'Trail Roll' && postReload.g3.owner === bId && postReload.g3.cooldownUntil === preReload.g3.cooldownUntil && postReload.g3.cooldownUntil > 0 &&
      postReload.b0 && postReload.b0.name === 'Bob Base' && postReload.b0.owner === bId && postReload.all.length === 5 &&
      postReload.builds === 3 && postReload.chests.length === 1 && !!chestY && postReload.chests[0].uid === chestY.uid &&
      bAfterReload.all === 5 && bAfterReload.owned.length === 2 && bAfterReload.cupAuth.length === 1 && bAfterReload.cupAuth[0] === aId,
      { preReload, postReload, bAfterReload });

    // ==================== 14. console/page errors ==============================
    check('no console errors or page errors on A or B during the whole real-browser run', A.errs.length === 0 && B.errs.length === 0, { a: A.errs.slice(0, 10), b: B.errs.slice(0, 10) });
  } catch (e) {
    console.error('PROBE EXCEPTION', e && e.stack || e);
    check('probe ran to completion without an uncaught exception', false, String(e && e.message || e));
  } finally {
    try { await browser.close(); } catch (e) { /* ignore */ }
  }
  console.log('RESULT ' + pass + '/' + checks.length + ' PASS, ' + fail + ' FAIL');
  if (fail) console.log('FAILED: ' + checks.filter((c) => !c.ok).map((c) => c.name).join(' || '));
  process.exitCode = fail ? 1 : 0;
})().catch((e) => { console.error(e); process.exit(1); });
