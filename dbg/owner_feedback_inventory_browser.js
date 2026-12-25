'use strict';
// Owner feedback item 14 BROWSER regression probe: inventory drag/drop stack
// rules in a real page with real DOM mouse/keyboard events and the real room.
//
// Real Edge browser + real DOM mouse events against a Dust server on an
// ALTERNATE port with an isolated DUST_STATE_FILE (never the owner's 8021 /
// .dust/state.json). One user owns a foundation with a furnace, a chest, a
// small chest and a loot backpack; the probe then exercises:
//   (a) same-item left-drag merge with leftover kept in the source, both in
//       the inventory and into containers (never swapping/losing units);
//   (b) middle-click half split (source keeps floor(n/2), drag carries
//       ceil(n/2)) from inventory, chest, furnace (fuel/ore/output) and
//       backpack, including overflow back to the source and cancel outside;
//   (c) shift-click auto-transfer in both directions for chest, small chest,
//       furnace (wood->fuel, ore->matching/empty ore, never output;
//       fuel/ore/output->inventory) and backpack;
//   (d) the drag ghost is positioned at the click point on mousedown before
//       any mousemove for all four drag sources.
//
// Usage (from the worktree root; BASE_URL is REQUIRED and must be an isolated
// alternate-port server, never the owner's shared 8021):
//   $env:PORT='8037'; $env:DUST_STATE_FILE='.qwen/inventory-probe-state.json'; node server.js
//   $env:BASE_URL='http://localhost:8037'; node dbg/owner_feedback_inventory_browser.js
// It refuses to run without an explicit BASE_URL so it can never touch the
// owner's 8021 server or .dust/state.json by accident. Stop the server
// afterwards; the probe never starts or stops one itself. The fast, serverless
// deterministic logic probe is dbg/owner_feedback_inventory_unit.js.
//
// Native CDP mouse/keyboard input is used (not dbg/virtual_input) because
// shift-click needs a real `shiftKey` modifier on mousedown, which the
// synthetic MouseEvent wrapper cannot carry. Pointer lock is stubbed to a
// resolved promise and the canvas is never clicked, so no native pointer
// capture can touch the host pointer; the probe opens the inventory directly
// through the normal toggle API.
const path = require('path');
const puppeteer = require('puppeteer-core');
const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL;
if (!BASE) {
  console.error('Refusing to run: set BASE_URL to an isolated alternate-port Dust server (for example http://localhost:8037). Never run this probe against the owner\'s 8021 server.');
  process.exit(2);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok });
    let extra = '';
    if (detail !== undefined) {
      try { extra = ' | ' + JSON.stringify(detail).slice(0, 1200); } catch (e) { extra = ' | ' + String(detail); }
    }
    console.log((ok ? 'PASS ' : 'FAIL ') + name + extra);
  };
  let browser;
  const logs = [];
  const pageErrors = [];
  try {
    browser = await puppeteer.launch({
      executablePath: EDGE, headless: 'shell', protocolTimeout: 300000,
      args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
    });
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720 });
    page.on('console', (m) => { if (m.type() === 'error') logs.push(m.text()); });
    page.on('pageerror', (e) => pageErrors.push('PAGEERROR ' + e.message));
    await page.evaluateOnNewDocument(() => {
      // Keep the probe's native mouse/keyboard gestures from ever grabbing a
      // native pointer lock on the host desktop.
      Element.prototype.requestPointerLock = function requestPointerLock() { return Promise.resolve(); };
    });
    await page.goto(`${BASE}/index.html?room=ownerinv_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.deploy && window.__island.backpacks && window.__island.multiplayer.online === true', { timeout: 120000 });
    await sleep(750);
    const ev = (fn, ...args) => page.evaluate(fn, ...args);

    // ===================== fixture: one owned foundation + containers =====================
    const setup = await ev(async () => {
      const I = __island, wait = (ms) => new Promise((r) => setTimeout(r, ms));
      I.build.exitBuild(); I.build.clearAll(); I.warp(20, 20); I.tick(0.001);
      // Let the authoritative room learn our position before any build:add /
      // chest:set / furnace:set access check runs on the server.
      I.multiplayer.syncNow();
      await wait(80);
      // The authoritative room charges a build_plan + wood for the foundation;
      // sync a throwaway build fixture so the server accepts its build:add.
      for (let i = 0; i < inv.length; i++) inv[i] = null;
      inv[0] = { id: 'build_plan', count: 1 };
      inv[1] = { id: 'wood', count: 1000 };
      inv[2] = { id: 'stone', count: 1000 };
      inv[24] = { id: 'rock', count: 1 };
      renderSlots();
      I.multiplayer.syncLoadoutNow(true);
      await wait(320);
      const fp = I.build.placeAt('foundation_sq', { type: 'foundation_sq', x: 20, z: 16.9, yaw: 0 });
      if (!fp || !fp.ok) return { error: 'foundation: ' + (fp && fp.reason) };
      const base = fp.piece.maxY;
      const f = placeFurnace({ x: 19.0, z: 16.9, base, supportId: fp.piece.id, yaw: 0 });
      const c = placeChest({ type: 'chest', x: 20.6, z: 16.9, base, supportId: fp.piece.id, yaw: 0 });
      const sc = placeChest({ type: 'small_chest', x: 20.0, z: 15.9, base, supportId: fp.piece.id, yaw: 0 });
      if (!f || !c || !sc) return { error: 'placement failed', f: !!f, c: !!c, sc: !!sc };
      const bp = upsertBackpack({
        uid: 'owner-feedback-inv-' + Date.now(), ownerId: 'probe', ownerName: 'Probe', items: [],
        x: 20.0, y: base, z: 18.0, yaw: 0,
      });
      window.__probe = { f, c, sc, bp, base, fpId: fp.piece.id };
      window.__setInv = (entries) => {
        for (let i = 0; i < inv.length; i++) inv[i] = null;
        for (const [i, id, count] of entries) inv[i] = id ? { id, count } : null;
        renderSlots();
      };
      window.__setItems = (key, entries, slots) => {
        const P = window.__probe, rec = P[key];
        const arr = new Array(slots).fill(null);
        for (const [i, id, count] of entries) arr[i] = id ? { id, count } : null;
        rec.items = arr;
        if ((key === 'c' || key === 'sc') && chestOpenRec === rec) renderChestUI();
        if (key === 'bp' && backpackOpenRec === rec) renderBackpackUI();
        return rec.items.length;
      };
      window.__setFurnace = (spec) => {
        const rec = window.__probe.f;
        rec.fuel = { id: 'wood', count: spec.fuel === undefined ? 0 : spec.fuel };
        const ore = (spec.ore || []).map((s) => s ? { id: s[0], count: s[1] } : null);
        while (ore.length < 2) ore.push(null);
        rec.ore = ore.slice(0, 2);
        const out = (spec.output || []).map((s) => s ? { id: s[0], count: s[1] } : null);
        while (out.length < 3) out.push(null);
        rec.output = out.slice(0, 3);
        rec.on = false;
        if (furnaceOpenRec === rec) renderFurnaceUI();
      };
      window.__closeAll = () => {
        const I2 = __island;
        if (I2.deploy.open) I2.deploy.closeFurnace(false);
        if (I2.deploy.chestOpen) I2.deploy.closeChest(false);
        if (I2.backpacks.open) I2.backpacks.close(false);
        if (I2.inventory.open) I2.inventory.toggle(false, false);
      };
      window.__open = (name) => {
        const P = window.__probe, I2 = __island;
        window.__closeAll();
        if (name === 'inv') { I2.inventory.toggle(true, false); return true; }
        if (name === 'chest') return I2.deploy.openChest(P.c);
        if (name === 'small') return I2.deploy.openChest(P.sc);
        if (name === 'furnace') return I2.deploy.openFurnace(P.f);
        if (name === 'backpack') return I2.backpacks.openBag(P.bp);
        return false;
      };
      await wait(500);
      return {
        base, fUid: f.netUid, cUid: c.netUid, scUid: sc.netUid, bpUid: bp.uid,
        placed: I.deploy.placed.length, builds: I.build.count(),
        fPlaced: I.deploy.placed.includes(f), cPlaced: I.deploy.placed.includes(c), scPlaced: I.deploy.placed.includes(sc),
        accessF: containerAccessCheck(f).ok, accessC: containerAccessCheck(c).ok, accessSC: containerAccessCheck(sc).ok,
        woodStack: ITEMS.wood.stack, stoneStack: ITEMS.stone.stack,
      };
    });
    check('fixture: owned foundation + furnace + chest + small chest + loot backpack exist and are accessible in the real room',
      setup && !setup.error && setup.placed === 3 && setup.builds === 1 && setup.fPlaced && setup.cPlaced && setup.scPlaced && setup.accessF && setup.accessC && setup.accessSC,
      setup);
    if (!setup || setup.error) throw new Error('fixture setup failed: ' + JSON.stringify(setup));
    const W = setup.woodStack || 1000;

    // ---------- shared DOM/state helpers ----------
    const center = async (selector) => page.$eval(selector, (el) => {
      const b = el.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2, w: b.width, h: b.height };
    });
    const slotSel = (i) => (i >= 24 ? `#hotbar .slot[data-slot="${i}"]` : `#inv-upper .slot[data-slot="${i}"]`);
    const chestSel = (i) => `#chest-ui .chest-slot[data-chest-slot="${i}"]`;
    const bpSel = (i) => `#backpack-ui .backpack-slot[data-backpack-slot="${i}"]`;
    const fSel = (kind, index = 0) => (kind === 'fuel' ? '#furnace-fuel-slot' : kind === 'ore' ? `#furnace-ore-slot-${index}` : `#furnace-output-slot-${index}`);
    const OUTSIDE = { x: 1110, y: 320 };
    const setInv = (entries) => ev((entries) => { window.__setInv(entries); }, entries);
    const setC = (entries, key = 'c', slots = 48) => ev(({ entries, key, slots }) => window.__setItems(key, entries, slots), { entries, key, slots });
    const setF = (spec) => ev((spec) => window.__setFurnace(spec), spec);
    const open = async (name) => {
      const ok = await ev((name) => window.__open(name), name);
      await sleep(240);
      return ok;
    };
    const getState = () => ev(() => {
      const P = window.__probe, g = document.getElementById('drag-ghost');
      const pack = (arr) => (arr ? arr.map((s) => (s ? { id: s.id, count: s.count } : null)) : null);
      let dragInfo = null;
      try {
        dragInfo = drag ? {
          slot: drag.slot, furnace: !!drag.furnace, kind: drag.kind, index: drag.index,
          chest: !!drag.chest, backpack: !!drag.backpack, split: !!drag.split,
          carried: drag.carried ? { id: drag.carried.id, count: drag.carried.count } : null,
          splitInitial: drag.splitInitial,
        } : null;
      } catch (e) { dragInfo = 'ERR ' + e.message; }
      const vm = (() => { try { return __island.vm; } catch (e) { return null; } })();
      return {
        inv: pack(inv), chest: pack(P.c.items), small: pack(P.sc.items), bp: pack(P.bp.items),
        fuel: P.f.fuel ? { id: P.f.fuel.id, count: P.f.fuel.count } : null,
        ore: pack(P.f.ore), output: pack(P.f.output), on: !!P.f.on,
        ghost: { display: getComputedStyle(g).display, left: parseFloat(g.style.left) || 0, top: parseFloat(g.style.top) || 0, bg: !!g.style.backgroundImage },
        drag: dragInfo,
        open: { inv: __island.inventory.open, furnace: __island.deploy.open, chest: __island.deploy.chestOpen, backpack: __island.backpacks.open },
        selected: __island.inventory.selected, vm,
        dropped: __island.inventory.dropped.length,
      };
    });
    const eq = (s, id, count) => !!s && s.id === id && s.count === count;
    const localTotal = (st, id, keys) => {
      let n = 0;
      for (const k of keys) {
        const val = st[k];
        if (Array.isArray(val)) { for (const s of val) if (s && s.id === id) n += s.count; }
        else if (val && val.id === id) n += val.count;
      }
      return n;
    };
    const mouseDrag = async (fromSel, toSel, button = 'left', steps = 8) => {
      const a = await center(fromSel);
      const b = typeof toSel === 'string' ? await center(toSel) : toSel;
      await page.mouse.move(a.x, a.y); await sleep(35);
      await page.mouse.down({ button }); await sleep(45);
      await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 }); await sleep(25);
      await page.mouse.move(b.x, b.y, { steps }); await sleep(35);
      await page.mouse.up({ button }); await sleep(200);
    };
    // Middle-click split: returns the mid-drag snapshot (taken BEFORE any
    // mousemove after mousedown) plus a click-coordinate ghost check.
    const middleDrag = async (fromSel, toPoint, { outside = false, steps = 8 } = {}) => {
      const a = await center(fromSel);
      const b = outside ? OUTSIDE : (typeof toPoint === 'string' ? await center(toPoint) : toPoint);
      await page.mouse.move(a.x, a.y); await sleep(35);
      await page.mouse.down({ button: 'middle' });
      const mid = await getState();
      const ghostAtClick = { dx: +(mid.ghost.left - a.x).toFixed(2), dy: +(mid.ghost.top - a.y).toFixed(2) };
      await sleep(40);
      if (!outside) {
        await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 }); await sleep(25);
      }
      await page.mouse.move(b.x, b.y, { steps }); await sleep(35);
      await page.mouse.up({ button: 'middle' }); await sleep(220);
      return { a, b, mid, ghostAtClick, after: await getState() };
    };
    const shiftClick = async (selector) => {
      const p = await center(selector);
      await page.mouse.move(p.x, p.y); await sleep(30);
      await page.keyboard.down('Shift'); await sleep(25);
      await page.mouse.down({ button: 'left' }); await sleep(35);
      await page.mouse.up({ button: 'left' }); await sleep(35);
      await page.keyboard.up('Shift'); await sleep(200);
      return getState();
    };

    // ===================== (d) ghost at mousedown, before any mousemove =====================
    // Plain inventory source.
    await open('inv');
    await setInv([[0, 'wood', 7], [1, 'stone', 3], [24, 'rock', 1]]);
    {
      const p = await center(slotSel(0));
      await page.mouse.move(p.x, p.y); await sleep(40);
      await page.mouse.down({ button: 'left' }); await sleep(45);
      const s = await getState();
      await page.mouse.up({ button: 'left' }); await sleep(140);
      const after = await getState();
      check('(d) inventory drag: ghost is visible at the exact click point on mousedown before any mousemove, then hides on mouseup with state unchanged',
        s.ghost.display === 'block' && s.ghost.bg && Math.abs(s.ghost.left - p.x) <= 1.5 && Math.abs(s.ghost.top - p.y) <= 1.5 && s.drag && s.drag.slot === 0 &&
        after.ghost.display === 'none' && eq(after.inv[0], 'wood', 7) && eq(after.inv[1], 'stone', 3) && after.drag === null,
        { p, before: s.ghost, drag: s.drag, afterGhost: after.ghost, inv: after.inv.slice(0, 2) });
    }
    // Furnace fuel source.
    await open('furnace');
    await setF({ fuel: 7, ore: [[], []], output: [] });
    await setInv([[0, 'stone', 3]]);
    {
      const p = await center(fSel('fuel'));
      await page.mouse.move(p.x, p.y); await sleep(40);
      await page.mouse.down({ button: 'left' }); await sleep(45);
      const s = await getState();
      await page.mouse.up({ button: 'left' }); await sleep(140);
      const after = await getState();
      check('(d) furnace drag: ghost appears at the furnace-slot click point on mousedown before any mousemove; releasing on the same slot cancels with fuel unchanged',
        s.ghost.display === 'block' && s.ghost.bg && Math.abs(s.ghost.left - p.x) <= 1.5 && Math.abs(s.ghost.top - p.y) <= 1.5 && s.drag && s.drag.furnace && s.drag.kind === 'fuel' &&
        after.ghost.display === 'none' && after.drag === null && after.fuel && after.fuel.count === 7 && after.open.furnace === true,
        { p, ghost: s.ghost, drag: s.drag, afterGhost: after.ghost, fuel: after.fuel });
    }
    // Chest source.
    await open('chest');
    await setC([[0, 'wood', 7]], 'c', 48);
    await setInv([[0, 'stone', 3]]);
    {
      const p = await center(chestSel(0));
      await page.mouse.move(p.x, p.y); await sleep(40);
      await page.mouse.down({ button: 'left' }); await sleep(45);
      const s = await getState();
      await page.mouse.up({ button: 'left' }); await sleep(140);
      const after = await getState();
      check('(d) chest drag: ghost appears at the chest-slot click point on mousedown before any mousemove; releasing on the same slot leaves the stack intact',
        s.ghost.display === 'block' && s.ghost.bg && Math.abs(s.ghost.left - p.x) <= 1.5 && Math.abs(s.ghost.top - p.y) <= 1.5 && s.drag && s.drag.chest && s.drag.slot === 0 &&
        after.ghost.display === 'none' && after.drag === null && eq(after.chest[0], 'wood', 7) && after.open.chest === true,
        { p, ghost: s.ghost, drag: s.drag, afterGhost: after.ghost, chest0: after.chest[0] });
    }
    // Backpack source.
    await open('backpack');
    await setC([[0, 'wood', 7]], 'bp', 30);
    await setInv([[0, 'stone', 3]]);
    {
      const p = await center(bpSel(0));
      await page.mouse.move(p.x, p.y); await sleep(40);
      await page.mouse.down({ button: 'left' }); await sleep(45);
      const s = await getState();
      await page.mouse.up({ button: 'left' }); await sleep(140);
      const after = await getState();
      check('(d) backpack drag: ghost appears at the backpack-slot click point on mousedown before any mousemove; releasing on the same slot leaves the stack intact',
        s.ghost.display === 'block' && s.ghost.bg && Math.abs(s.ghost.left - p.x) <= 1.5 && Math.abs(s.ghost.top - p.y) <= 1.5 && s.drag && s.drag.backpack && s.drag.slot === 0 &&
        after.ghost.display === 'none' && after.drag === null && eq(after.bp[0], 'wood', 7) && after.open.backpack === true,
        { p, ghost: s.ghost, drag: s.drag, afterGhost: after.ghost, bp0: after.bp[0] });
    }

    // ===================== (a) inventory same-item merge / overflow =====================
    await open('inv');
    await setInv([[0, 'wood', 300], [1, 'wood', 500]]);
    await mouseDrag(slotSel(0), slotSel(1));
    let st = await getState();
    check(`(a) inventory drag: wood 300 onto non-full wood 500 merges into one 800 stack in the target and empties the source`,
      st.inv[0] === null && eq(st.inv[1], 'wood', 800) && localTotal(st, 'wood', ['inv']) === 800,
      { inv0: st.inv[0], inv1: st.inv[1] });

    await setInv([[0, 'wood', 400], [1, 'wood', W - 200]]);
    await mouseDrag(slotSel(0), slotSel(1));
    st = await getState();
    check(`(a) inventory overflow: wood 400 onto wood ${W - 200} fills the target to ${W} and keeps the 200 leftover in the source (no swap, total conserved)`,
      eq(st.inv[1], 'wood', W) && eq(st.inv[0], 'wood', 200) && localTotal(st, 'wood', ['inv']) === W + 200,
      { inv0: st.inv[0], inv1: st.inv[1], total: localTotal(st, 'wood', ['inv']) });

    await setInv([[0, 'wood', 300], [1, 'wood', W]]);
    await mouseDrag(slotSel(0), slotSel(1));
    st = await getState();
    check('(a) inventory full target: dragging wood 300 onto an already full wood stack is a no-op — the stacks never swap and nothing vanishes',
      eq(st.inv[0], 'wood', 300) && eq(st.inv[1], 'wood', W) && localTotal(st, 'wood', ['inv']) === W + 300,
      { inv0: st.inv[0], inv1: st.inv[1] });

    await setInv([[0, 'stone', 5], [1, 'wood', 20]]);
    await mouseDrag(slotSel(0), slotSel(1));
    st = await getState();
    check('(a) different-item inventory drag still swaps (existing hotbar/upper swap behavior kept): stone 5 <-> wood 20',
      eq(st.inv[0], 'wood', 20) && eq(st.inv[1], 'stone', 5),
      { inv0: st.inv[0], inv1: st.inv[1] });

    await setInv([[24, 'wood', 500], [0, 'wood', 300]]);
    await ev(() => { selectHotbar(0); });
    await sleep(100);
    const vmBefore = await getState();
    await mouseDrag(slotSel(0), slotSel(24));
    st = await getState();
    check('(a) merging into the selected hotbar stack updates the same held wood viewmodel and its count, leaving the leftover in the source',
      vmBefore.vm === 'wood' && eq(st.inv[24], 'wood', 800) && st.inv[0] === null && st.vm === 'wood' && st.selected === 0,
      { beforeVm: vmBefore.vm, inv0: st.inv[0], inv24: st.inv[24], vm: st.vm, selected: st.selected });

    // -------- (b) inventory middle-click half split --------
    await setInv([[0, 'wood', 7]]);
    {
      const r = await middleDrag(slotSel(0), slotSel(1));
      check('(b) inventory middle split (odd 7 -> floor 3 + ceil 4) into an empty slot: source keeps 3, carried 4 lands in the destination; mid-drag carry + click-point ghost visible',
        r.mid.ghost.display === 'block' && Math.abs(r.ghostAtClick.dx) <= 1.5 && Math.abs(r.ghostAtClick.dy) <= 1.5 &&
        r.mid.drag && r.mid.drag.split && r.mid.drag.carried && r.mid.drag.carried.id === 'wood' && r.mid.drag.carried.count === 4 &&
        eq(r.mid.inv[0], 'wood', 3) && eq(r.after.inv[0], 'wood', 3) && eq(r.after.inv[1], 'wood', 4) && r.after.ghost.display === 'none' && localTotal(r.after, 'wood', ['inv']) === 7,
        { mid: { inv0: r.mid.inv[0], carried: r.mid.drag && r.mid.drag.carried, ghost: r.mid.ghost }, after: { inv0: r.after.inv[0], inv1: r.after.inv[1] } });
    }
    await setInv([[0, 'stone', 8]]);
    await middleDrag(slotSel(0), slotSel(1));
    st = await getState();
    check('(b) inventory middle split (even 8 -> 4 + 4): source keeps 4 and the destination gets 4', eq(st.inv[0], 'stone', 4) && eq(st.inv[1], 'stone', 4) && localTotal(st, 'stone', ['inv']) === 8,
      { inv0: st.inv[0], inv1: st.inv[1] });

    await setInv([[0, 'wood', 7], [1, 'wood', W - 2]]);
    await middleDrag(slotSel(0), slotSel(1));
    st = await getState();
    check('(b) inventory split onto a nearly-full same-item inventory stack: target fills to 1000 with 2, the other 2 return to the source (3+2=5), total conserved',
      eq(st.inv[0], 'wood', 5) && eq(st.inv[1], 'wood', W) && localTotal(st, 'wood', ['inv']) === W + 5,
      { inv0: st.inv[0], inv1: st.inv[1], total: localTotal(st, 'wood', ['inv']) });

    await setInv([[0, 'stone', 7], [1, 'wood', 50]]);
    await middleDrag(slotSel(0), slotSel(1));
    st = await getState();
    check('(b) inventory split refused on a different occupied inventory item: carried stone returns to its source slot, both stacks unchanged (no swap)',
      eq(st.inv[0], 'stone', 7) && eq(st.inv[1], 'wood', 50), { inv0: st.inv[0], inv1: st.inv[1] });

    await setInv([[0, 'wood', 7]]);
    await middleDrag(slotSel(0), slotSel(0));
    st = await getState();
    check('(b) inventory split dropped back onto its own source slot recombines the stack to the original 7', eq(st.inv[0], 'wood', 7) && st.inv[1] === null, { inv0: st.inv[0], inv1: st.inv[1] });

    await setInv([[0, 'stone', 7]]);
    st = await getState();
    const droppedInv = st.dropped;
    await middleDrag(slotSel(0), null, { outside: true });
    st = await getState();
    check('(b) inventory split dropped outside every panel cancels with no loss: stone 7 is restored to its source slot, nothing is thrown into the world, ghost hidden',
      eq(st.inv[0], 'stone', 7) && st.dropped === droppedInv && st.ghost.display === 'none' && st.drag === null,
      { inv0: st.inv[0], dropped: [droppedInv, st.dropped], ghost: st.ghost });

    await setInv([[0, 'stone', 1]]);
    {
      const r = await middleDrag(slotSel(0), slotSel(1));
      check('(b) inventory split of a single item: source empties (floor(1/2)=0) and the carried 1 lands in the destination; the mid-drag source is already empty',
        r.mid.inv[0] === null && r.mid.drag && r.mid.drag.carried && r.mid.drag.carried.count === 1 && r.after.inv[0] === null && eq(r.after.inv[1], 'stone', 1) && localTotal(r.after, 'stone', ['inv']) === 1,
        { mid: { inv0: r.mid.inv[0], carried: r.mid.drag && r.mid.drag.carried }, after: { inv0: r.after.inv[0], inv1: r.after.inv[1] } });
    }
    await setInv([[0, 'stone', 1]]);
    st = await getState();
    const droppedSingle = st.dropped;
    await middleDrag(slotSel(0), null, { outside: true });
    st = await getState();
    check('(b) inventory split of a single item dropped outside restores exactly one item (no loss, no throw)', eq(st.inv[0], 'stone', 1) && st.dropped === droppedSingle && st.ghost.display === 'none',
      { inv0: st.inv[0], dropped: [droppedSingle, st.dropped] });

    // Selected-hotbar splits keep the held viewmodel in sync while the source
    // is cut on mousedown and after the item leaves the slot.
    await setInv([[24, 'wood', 7]]);
    await ev(() => { selectHotbar(0); });
    await sleep(100);
    {
      const r = await middleDrag(slotSel(24), slotSel(0));
      check('(b) splitting the selected held wood stack keeps the wood viewmodel held while the source keeps its 3, and the carried 4 lands in the upper slot',
        r.mid.drag && r.mid.drag.split && eq(r.mid.inv[24], 'wood', 3) && r.mid.vm === 'wood' && r.mid.selected === 0 &&
        eq(r.after.inv[24], 'wood', 3) && eq(r.after.inv[0], 'wood', 4) && r.after.vm === 'wood',
        { mid: { inv24: r.mid.inv[24], vm: r.mid.vm, selected: r.mid.selected }, after: { inv24: r.after.inv[24], inv0: r.after.inv[0], vm: r.after.vm } });
    }
    await setInv([[24, 'torch', 1]]);
    await ev(() => { selectHotbar(0); });
    await sleep(100);
    const torchHeld = await getState();
    {
      const r = await middleDrag(slotSel(24), slotSel(0));
      check('(b) middle-dragging the only selected torch clears the held viewmodel on mousedown and moves it to the destination; the source hotbar slot empties',
        torchHeld.vm === 'torch' && r.mid.inv[24] === null && r.mid.vm === null && r.mid.drag && r.mid.drag.carried && r.mid.drag.carried.id === 'torch' &&
        r.after.inv[24] === null && eq(r.after.inv[0], 'torch', 1) && r.after.vm === null,
        { before: torchHeld.vm, mid: { inv24: r.mid.inv[24], vm: r.mid.vm }, after: { inv24: r.after.inv[24], inv0: r.after.inv[0], vm: r.after.vm } });
    }
    await setInv([[24, 'torch', 1]]);
    await ev(() => { selectHotbar(0); });
    await sleep(100);
    await middleDrag(slotSel(24), null, { outside: true });
    st = await getState();
    check('(b) cancelling a selected-hotbar single-item split outside restores the torch in slot 24 and re-equips its held viewmodel', eq(st.inv[24], 'torch', 1) && st.vm === 'torch' && st.inv[0] === null,
      { inv24: st.inv[24], vm: st.vm, inv0: st.inv[0] });

    // ===================== (a/b) chest =====================
    if (!(await open('chest'))) check('chest opens for drag tests', false, await getState());
    await setInv([[0, 'wood', 400]]);
    await setC([[0, 'wood', 800]], 'c', 48);
    await mouseDrag(slotSel(0), chestSel(0));
    st = await getState();
    check('(a) container merge: dragging wood 400 onto chest wood 800 fills the chest stack to 1000 and keeps the 200 overflow in the inventory',
      eq(st.chest[0], 'wood', W) && eq(st.inv[0], 'wood', 200) && localTotal(st, 'wood', ['inv', 'chest']) === W + 200,
      { chest0: st.chest[0], inv0: st.inv[0], total: localTotal(st, 'wood', ['inv', 'chest']) });

    // -------- chest -> inventory middle split --------
    await setInv([]);
    await setC([[0, 'stone', 7]], 'c', 48);
    {
      const r = await middleDrag(chestSel(0), slotSel(5));
      st = r.after;
      check('(b) chest middle split: source chest keeps floor(7/2)=3, drag carries ceil=4 to an empty inventory slot; mid-drag shows the split carry + ghost at the click point',
        r.mid.ghost.display === 'block' && Math.abs(r.ghostAtClick.dx) <= 1.5 && Math.abs(r.ghostAtClick.dy) <= 1.5 &&
        r.mid.drag && r.mid.drag.split && r.mid.drag.carried && r.mid.drag.carried.id === 'stone' && r.mid.drag.carried.count === 4 &&
        eq(r.mid.chest[0], 'stone', 3) &&
        eq(st.chest[0], 'stone', 3) && eq(st.inv[5], 'stone', 4) && st.ghost.display === 'none' && localTotal(st, 'stone', ['inv', 'chest']) === 7,
        { mid: { ghost: r.mid.ghost, drag: r.mid.drag, chest0: r.mid.chest[0] }, chest0: st.chest[0], inv5: st.inv[5], total: localTotal(st, 'stone', ['inv', 'chest']) });
    }

    await setInv([[5, 'wood', W - 2]]);
    await setC([[0, 'wood', 7]], 'c', 48);
    st = await getState();
    const woodBefore = localTotal(st, 'wood', ['inv', 'chest']);
    await middleDrag(chestSel(0), slotSel(5));
    st = await getState();
    check('(b) chest split overflow: carried 4 wood only fits 2 into the target (room 2); the chest ends at 5 and the inventory target at 1000, total conserved',
      eq(st.chest[0], 'wood', 5) && eq(st.inv[5], 'wood', W) && localTotal(st, 'wood', ['inv', 'chest']) === woodBefore && woodBefore === W + 5,
      { chest0: st.chest[0], inv5: st.inv[5], before: woodBefore, after: localTotal(st, 'wood', ['inv', 'chest']) });

    await setInv([[5, 'wood', 50]]);
    await setC([[0, 'stone', 7]], 'c', 48);
    await middleDrag(chestSel(0), slotSel(5));
    st = await getState();
    check('(b) chest split rejected on a different occupied inventory item: the carried half returns to the chest and both stacks stay intact',
      eq(st.chest[0], 'stone', 7) && eq(st.inv[5], 'wood', 50),
      { chest0: st.chest[0], inv5: st.inv[5] });

    await setInv([]);
    await setC([[0, 'stone', 7]], 'c', 48);
    st = await getState();
    const droppedBefore = st.dropped;
    await middleDrag(chestSel(0), null, { outside: true });
    st = await getState();
    check('(b) chest split dropped outside every panel cancels with no loss: the stack is fully back in the chest, nothing is thrown into the world, ghost hidden',
      eq(st.chest[0], 'stone', 7) && st.dropped === droppedBefore && st.ghost.display === 'none' && st.drag === null,
      { chest0: st.chest[0], dropped: [droppedBefore, st.dropped], ghost: st.ghost });

    // -------- chest -> chest middle split --------
    await setInv([]);
    await setC([[0, 'wood', 7]], 'c', 48);
    await middleDrag(chestSel(0), chestSel(2));
    st = await getState();
    check('(b) chest-to-chest middle split: wood 7 in chest slot 0 becomes 3 in slot 0 and carries 4 into empty slot 2',
      eq(st.chest[0], 'wood', 3) && eq(st.chest[2], 'wood', 4) && localTotal(st, 'wood', ['chest']) === 7,
      { chest0: st.chest[0], chest2: st.chest[2] });

    await setC([[0, 'wood', 7], [2, 'wood', W - 2]], 'c', 48);
    await middleDrag(chestSel(0), chestSel(2));
    st = await getState();
    check('(b) chest-to-chest split overflow: target fills to 1000, source keeps 3+2=5, total conserved',
      eq(st.chest[0], 'wood', 5) && eq(st.chest[2], 'wood', W),
      { chest0: st.chest[0], chest2: st.chest[2], total: localTotal(st, 'wood', ['chest']) });

    await setC([[0, 'stone', 7], [2, 'wood', 50]], 'c', 48);
    await middleDrag(chestSel(0), chestSel(2));
    st = await getState();
    check('(b) chest-to-chest split refused on a different occupied slot: the carried half returns to its source slot, no swap',
      eq(st.chest[0], 'stone', 7) && eq(st.chest[2], 'wood', 50),
      { chest0: st.chest[0], chest2: st.chest[2] });

    // -------- inventory -> chest middle split --------
    await setC([], 'c', 48);
    await setInv([[5, 'stone', 7]]);
    await middleDrag(slotSel(5), chestSel(4));
    st = await getState();
    check('(b) inventory middle split into an empty chest slot: inventory keeps stone 3, the drag carries 4 into the chest',
      eq(st.inv[5], 'stone', 3) && eq(st.chest[4], 'stone', 4) && localTotal(st, 'stone', ['inv', 'chest']) === 7,
      { inv5: st.inv[5], chest4: st.chest[4] });

    await setC([[4, 'wood', W - 2]], 'c', 48);
    await setInv([[5, 'wood', 7]]);
    await middleDrag(slotSel(5), chestSel(4));
    st = await getState();
    check('(b) inventory split into a nearly-full same-item chest slot: only 2 fit into the chest (1000), the other 2 return to the inventory source (3+2=5)',
      eq(st.chest[4], 'wood', W) && eq(st.inv[5], 'wood', 5) && localTotal(st, 'wood', ['inv', 'chest']) === W + 5,
      { inv5: st.inv[5], chest4: st.chest[4], total: localTotal(st, 'wood', ['inv', 'chest']) });

    await setC([[4, 'wood', 50]], 'c', 48);
    await setInv([[5, 'stone', 7]]);
    await middleDrag(slotSel(5), chestSel(4));
    st = await getState();
    check('(b) inventory split refused on a different occupied chest item: the carried half is restored to the inventory slot, both stacks unchanged',
      eq(st.inv[5], 'stone', 7) && eq(st.chest[4], 'wood', 50),
      { inv5: st.inv[5], chest4: st.chest[4] });

    // -------- shift-click inventory -> chest / chest -> inventory --------
    await setInv([[0, 'wood', 500], [1, 'wood', 900], [2, 'stone', 10]]);
    await setC([[0, 'wood', 600], [1, 'stone', 5], [2, 'wood', 300]], 'c', 48);
    st = await shiftClick(slotSel(0));
    const domChest0 = await ev(() => { const el = document.querySelector('#chest-ui .chest-slot[data-chest-slot="0"]'); return { count: el.querySelector('.chest-count').textContent, bg: !!el.style.backgroundImage, item: el.dataset.item }; });
    check('(c) shift-click inventory->chest fills matching stacks first: wood 500 fills chest wood 600->1000 and puts the remaining 100 onto the next matching stack 300->400; source empties; DOM shows x1000',
      eq(st.chest[0], 'wood', W) && eq(st.chest[2], 'wood', 400) && eq(st.chest[1], 'stone', 5) && st.inv[0] === null && domChest0.count === 'x1000' && domChest0.bg && domChest0.item === 'wood',
      { chest: st.chest.slice(0, 3), inv0: st.inv[0], domChest0 });

    st = await shiftClick(slotSel(1));
    check('(c) shift-click inventory->chest keeps filling matching stacks then uses the first empty slot: wood 900 tops stack 2 to 1000 and puts 300 in empty slot 3',
      eq(st.chest[0], 'wood', W) && eq(st.chest[2], 'wood', W) && eq(st.chest[3], 'wood', 300) && st.inv[1] === null,
      { chest: st.chest.slice(0, 4), inv1: st.inv[1] });

    st = await shiftClick(slotSel(2));
    check('(c) shift-click inventory->chest merges a non-wood stack into its matching stack: stone 10 + stone 5 -> stone 15, source empties, no drag started',
      eq(st.chest[1], 'stone', 15) && st.inv[2] === null && st.ghost.display === 'none' && st.drag === null,
      { chest1: st.chest[1], inv2: st.inv[2], ghost: st.ghost });

    // Full chest: all 48 slots filled (0 = full wood, rest stone 1) -> leftover stays.
    const fullChest = [[0, 'wood', W]];
    for (let i = 1; i < 48; i++) fullChest.push([i, 'stone', 1]);
    await setC(fullChest, 'c', 48);
    await setInv([[0, 'wood', 50]]);
    st = await shiftClick(slotSel(0));
    check('(c) shift-click inventory->chest with every slot full leaves the stack untouched in the inventory (no loss, no drag ghost)',
      eq(st.inv[0], 'wood', 50) && eq(st.chest[0], 'wood', W) && st.ghost.display === 'none' && st.drag === null,
      { inv0: st.inv[0], chest0: st.chest[0], ghost: st.ghost });

    // Chest -> inventory: fill all 30 inventory slots with stone 1, except
    // slot 9 = wood W-500, slot 10 = empty, slot 11 = empty (hotbar full).
    const invFixture = [];
    for (let i = 0; i < 30; i++) invFixture.push([i, 'stone', 1]);
    invFixture[9] = [9, 'wood', W - 500];
    invFixture[10] = [10, null, 0];
    invFixture[11] = [11, null, 0];
    await setInv(invFixture);
    await setC([[4, 'wood', 700], [5, 'stone', 3]], 'c', 48);
    st = await shiftClick(chestSel(4));
    const domChest4 = await ev(() => { const el = document.querySelector('#chest-ui .chest-slot[data-chest-slot="4"]'); return { count: el.querySelector('.chest-count').textContent, bg: !!el.style.backgroundImage }; });
    check('(c) shift-click chest->inventory merges into the matching inventory stack first: wood 700 fills slot 9 from 500 to 1000 and puts the remaining 200 into the first empty upper slot 10; chest slot clears',
      eq(st.inv[9], 'wood', W) && eq(st.inv[10], 'wood', 200) && st.chest[4] === null && domChest4.count === '' && !domChest4.bg && st.ghost.display === 'none',
      { inv9: st.inv[9], inv10: st.inv[10], chest4: st.chest[4], domChest4 });

    st = await shiftClick(chestSel(5));
    check('(c) shift-click chest->inventory with no matching wood/stone room uses matching stone stacks first: stone 3 -> slot 0 stone 1 becomes 4, chest slot 5 clears',
      eq(st.inv[0], 'stone', 4) && st.chest[5] === null && eq(st.inv[9], 'wood', W) && eq(st.inv[10], 'wood', 200),
      { inv0: st.inv[0], chest5: st.chest[5], inv9: st.inv[9], inv10: st.inv[10] });

    // Shift-click must not select a non-selected hotbar slot, and moving the
    // selected held stack out must clear the viewmodel.
    await setC([], 'c', 48);
    await setInv([[24, 'rock', 1], [25, 'torch', 1], [0, 'stone', 1]]);
    await ev(() => { selectHotbar(0); });
    await sleep(100);
    st = await shiftClick(slotSel(25));
    const selAfterNonSelected = st.selected;
    st = await shiftClick(slotSel(24));
    check('(c) shift-clicking hotbar stacks does not change the selected slot for a non-selected stack; moving the selected held stack into the chest empties slot 24 and clears the held viewmodel',
      selAfterNonSelected === 0 && st.selected === 0 && st.inv[24] === null && st.inv[25] === null && eq(st.chest[0], 'torch', 1) && eq(st.chest[1], 'rock', 1) && st.vm === null,
      { selAfterNonSelected, selected: st.selected, inv24: st.inv[24], inv25: st.inv[25], chest: st.chest.slice(0, 2), vm: st.vm });

    // Closing the panel mid-drag is another cancel path: the carried half must
    // be returned to its chest source and the panel must still close cleanly.
    await setInv([]);
    await setC([[0, 'stone', 7]], 'c', 48);
    {
      const p = await center(chestSel(0));
      await page.mouse.move(p.x, p.y); await sleep(30);
      await page.mouse.down({ button: 'middle' }); await sleep(60);
      const mid = await getState();
      await page.keyboard.press('Tab'); await sleep(120);
      const closed = await getState();
      await page.mouse.up({ button: 'middle' }); await sleep(280);
      const after = await getState();
      check('(b) closing the chest with Tab while a middle-split drag is held cancels the drag and returns the carried half to the chest (3+4=7, no loss, panel closed, no ghost/drag left)',
        mid.drag && mid.drag.split && eq(mid.chest[0], 'stone', 3) && closed.open.chest === false &&
        eq(closed.chest[0], 'stone', 7) && eq(after.chest[0], 'stone', 7) && after.inv.every((s) => !s) && after.ghost.display === 'none' && after.drag === null,
        { mid: { chest0: mid.chest[0], drag: mid.drag && mid.drag.split }, closed: { open: closed.open.chest, chest0: closed.chest[0] }, after: { chest0: after.chest[0], inv: after.inv, ghost: after.ghost, drag: after.drag } });
    }

    // -------- small chest shift-click both directions --------
    if (!(await open('small'))) check('small chest opens for shift-click tests', false, await getState());
    await setInv([[0, 'wood', 300], [1, 'stone', 4]]);
    await setC([[0, 'wood', 500], [1, 'stone', 2]], 'sc', 18);
    st = await shiftClick(slotSel(0));
    const smallAfterInv = st.small.slice(0, 3);
    st = await shiftClick(slotSel(1));
    check('(c) small chest (18 slots) shift-click inventory->small chest: wood 300 fills its matching wood 500->800, stone 4 fills matching stone 2->6; sources empty',
      eq(smallAfterInv[0], 'wood', 800) && eq(st.small[0], 'wood', 800) && eq(st.small[1], 'stone', 6) && st.inv[0] === null && st.inv[1] === null,
      { smallAfterInv, small: st.small.slice(0, 3), inv0: st.inv[0], inv1: st.inv[1] });

    const invSmallFixture = [];
    for (let i = 0; i < 30; i++) invSmallFixture.push([i, 'stone', 1]);
    invSmallFixture[0] = [0, 'wood', W - 300];
    invSmallFixture[1] = [1, null, 0];
    await setInv(invSmallFixture);
    await setC([[0, 'wood', 400]], 'sc', 18);
    st = await shiftClick('#chest-ui .chest-slot[data-chest-slot="0"]');
    check('(c) small chest shift-click small chest->inventory: wood 400 fills matching inventory wood 700->1000 and puts the remaining 100 into the first empty upper slot 1; small chest slot clears',
      eq(st.inv[0], 'wood', W) && eq(st.inv[1], 'wood', 100) && st.small[0] === null,
      { inv0: st.inv[0], inv1: st.inv[1], small0: st.small[0] });

    // ===================== (b/c) furnace =====================
    if (!(await open('furnace'))) check('furnace opens for transfer tests', false, await getState());
    await setF({ fuel: 0, ore: [], output: [] });
    await setInv([[0, 'wood', 900], [1, 'metal_ore', 30]]);
    await mouseDrag(slotSel(0), fSel('fuel'));
    await mouseDrag(slotSel(1), fSel('ore', 0));
    st = await getState();
    check('(a) furnace drag deposits merge correctly: wood 900 fills fuel from 0 and metal_ore 30 enters ore slot 0, both inventory sources empty',
      st.fuel && st.fuel.id === 'wood' && st.fuel.count === 900 && eq(st.ore[0], 'metal_ore', 30) && st.ore[1] === null && st.inv[0] === null && st.inv[1] === null,
      { fuel: st.fuel, ore: st.ore, inv: st.inv.slice(0, 2) });

    await setF({ fuel: 0, ore: [], output: [['charcoal', 5]] });
    await setInv([[0, 'wood', 600], [1, 'metal_ore', 40], [2, 'sulfur_ore', 20], [3, 'stone', 5], [4, 'metal_ore', 30], [5, 'charcoal', 10], [6, 'wood', 500]]);
    await shiftClick(slotSel(0));
    st = await getState();
    const afterWoodShift = { fuel: st.fuel, inv0: st.inv[0] };
    await shiftClick(slotSel(1));
    st = await getState();
    const afterOre1Shift = { ore: st.ore, inv1: st.inv[1] };
    await shiftClick(slotSel(2));
    st = await getState();
    const afterOre2Shift = { ore: st.ore, inv2: st.inv[2] };
    await shiftClick(slotSel(4));
    st = await getState();
    const afterMatchingOreShift = { ore: st.ore, inv4: st.inv[4] };
    await shiftClick(slotSel(3));
    st = await getState();
    const afterStoneShift = { inv3: st.inv[3], ore: st.ore, fuel: st.fuel };
    await shiftClick(slotSel(5));
    st = await getState();
    const afterCharcoalShift = { inv5: st.inv[5], output: st.output, fuel: st.fuel };
    await setF({ fuel: 900, ore: [['metal_ore', 70], ['sulfur_ore', 20]], output: [['charcoal', 5]] });
    st = await shiftClick(slotSel(6));
    check('(c) shift-click inventory->furnace: wood goes to fuel (600), ore fills a matching ore slot first (metal_ore 40->slot0, second metal_ore 30->slot0 70) then an empty ore slot (sulfur_ore 20->slot1), stone and charcoal are refused, and output is never a target',
      st.fuel && st.fuel.count === W && afterWoodShift.fuel.count === 600 && afterWoodShift.inv0 === null &&
      eq(afterOre1Shift.ore[0], 'metal_ore', 40) && afterOre1Shift.ore[1] === null && afterOre1Shift.inv1 === null &&
      eq(afterOre2Shift.ore[0], 'metal_ore', 40) && eq(afterOre2Shift.ore[1], 'sulfur_ore', 20) && afterOre2Shift.inv2 === null &&
      eq(afterMatchingOreShift.ore[0], 'metal_ore', 70) && afterMatchingOreShift.ore[1] && afterMatchingOreShift.ore[1].id === 'sulfur_ore' && afterMatchingOreShift.inv4 === null &&
      afterStoneShift.inv3 && afterStoneShift.inv3.id === 'stone' && afterStoneShift.inv3.count === 5 &&
      afterCharcoalShift.inv5 && afterCharcoalShift.inv5.id === 'charcoal' && afterCharcoalShift.inv5.count === 10 &&
      afterCharcoalShift.output[0] && afterCharcoalShift.output[0].id === 'charcoal' && afterCharcoalShift.output[0].count === 5 &&
      eq(st.inv[6], 'wood', 400) && eq(st.ore[0], 'metal_ore', 70) && eq(st.output[0], 'charcoal', 5) && st.ghost.display === 'none' && st.drag === null,
      { afterWoodShift, afterOre1Shift, afterOre2Shift, afterMatchingOreShift, afterStoneShift, afterCharcoalShift, final: { fuel: st.fuel, ore: st.ore, output: st.output, inv6: st.inv[6] } });

    // Furnace full: fuel full and both ore slots full; shift-click leaves sources.
    await setF({ fuel: W, ore: [['metal_ore', W], ['sulfur_ore', W]], output: [] });
    await setInv([[0, 'wood', 50], [1, 'metal_ore', 30]]);
    await shiftClick(slotSel(0));
    st = await shiftClick(slotSel(1));
    check('(c) shift-click inventory->furnace into a full firebox/full ore slots leaves both inventory stacks untouched and never spills into output',
      eq(st.inv[0], 'wood', 50) && eq(st.inv[1], 'metal_ore', 30) && st.fuel.count === W && eq(st.ore[0], 'metal_ore', W) && eq(st.ore[1], 'sulfur_ore', W) && st.output.every((s) => !s),
      { inv: st.inv.slice(0, 2), fuel: st.fuel, ore: st.ore, output: st.output });

    // Ore that overflows its matching stack continues into the empty second ore slot.
    await setF({ fuel: 0, ore: [['metal_ore', W - 10]], output: [] });
    await setInv([[0, 'metal_ore', 40]]);
    st = await shiftClick(slotSel(0));
    check('(c) shift-click ore overflow: metal_ore 40 fills the matching ore stack by 10 to 1000 and puts the remaining 30 in the empty second ore slot, inventory source empties, output untouched',
      eq(st.ore[0], 'metal_ore', W) && eq(st.ore[1], 'metal_ore', 30) && st.inv[0] === null && st.output.every((s) => !s),
      { ore: st.ore, inv0: st.inv[0], output: st.output });

    // Furnace -> inventory shift-click (fuel, ore, output).
    const invFurnaceFixture = [];
    for (let i = 0; i < 30; i++) invFurnaceFixture.push([i, 'stone', 1]);
    invFurnaceFixture[8] = [8, 'wood', W - 300];
    invFurnaceFixture[9] = [9, null, 0];
    invFurnaceFixture[10] = [10, null, 0];
    invFurnaceFixture[11] = [11, 'metal_ore', 5];
    await setInv(invFurnaceFixture);
    await setF({ fuel: 350, ore: [['metal_ore', 12]], output: [null, ['charcoal', 7]] });
    await shiftClick(fSel('ore', 0));
    st = await getState();
    const afterOreOut = { ore: st.ore, inv11: st.inv[11] };
    await shiftClick(fSel('output', 1));
    st = await getState();
    const afterOutputOut = { output: st.output, inv9: st.inv[9] };
    await shiftClick(fSel('fuel'));
    st = await getState();
    check('(c) shift-click furnace->inventory moves ore, output and fuel: metal_ore 12 merges into inventory 5->17, charcoal 7 goes to the first empty upper slot 9, fuel 350 tops matching wood 700->1000 (300) and puts the remaining 50 in slot 10, clearing the furnace',
      eq(afterOreOut.inv11, 'metal_ore', 17) && afterOreOut.ore[0] === null &&
      afterOutputOut.output[1] === null && eq(afterOutputOut.inv9, 'charcoal', 7) &&
      st.fuel && st.fuel.count === 0 && eq(st.inv[8], 'wood', W) && eq(st.inv[10], 'wood', 50) && eq(st.inv[11], 'metal_ore', 17),
      { afterOreOut, afterOutputOut, final: { fuel: st.fuel, inv8: st.inv[8], inv9: st.inv[9], inv10: st.inv[10], inv11: st.inv[11], ore: st.ore, output: st.output } });

    // -------- furnace middle split: fuel -> inventory --------
    await setF({ fuel: 7, ore: [], output: [] });
    await setInv([]);
    {
      const r = await middleDrag(fSel('fuel'), slotSel(5));
      check('(b) furnace fuel middle split: firebox keeps floor(7/2)=3 wood, drag carries 4 into an empty inventory slot; mid-drag carry and click-point ghost visible',
        r.mid.ghost.display === 'block' && Math.abs(r.ghostAtClick.dx) <= 1.5 && Math.abs(r.ghostAtClick.dy) <= 1.5 &&
        r.mid.drag && r.mid.drag.split && r.mid.drag.carried && r.mid.drag.carried.id === 'wood' && r.mid.drag.carried.count === 4 &&
        r.mid.fuel && r.mid.fuel.count === 3 && r.after.fuel && r.after.fuel.count === 3 && eq(r.after.inv[5], 'wood', 4) && r.after.ghost.display === 'none',
        { mid: { ghost: r.mid.ghost, drag: r.mid.drag, fuel: r.mid.fuel }, after: { fuel: r.after.fuel, inv5: r.after.inv[5], ghost: r.after.ghost } });
    }
    await setF({ fuel: 7, ore: [], output: [] });
    await setInv([[5, 'wood', W - 2]]);
    st = await getState();
    const woodPre = localTotal(st, 'wood', ['inv', 'fuel']);
    await middleDrag(fSel('fuel'), slotSel(5));
    st = await getState();
    check('(b) furnace fuel split overflow: carried 4 only fits 2 into the target (room 2); firebox keeps 3+2=5, target is 1000, total conserved',
      st.fuel.count === 5 && eq(st.inv[5], 'wood', W) && localTotal(st, 'wood', ['inv', 'fuel']) === woodPre && woodPre === W + 5,
      { fuel: st.fuel, inv5: st.inv[5], before: woodPre, after: localTotal(st, 'wood', ['inv', 'fuel']) });

    await setF({ fuel: 7, ore: [], output: [] });
    await setInv([]);
    st = await getState();
    const droppedFuel = st.dropped;
    await middleDrag(fSel('fuel'), null, { outside: true });
    st = await getState();
    check('(b) furnace fuel split dropped outside cancels safely: firebox is back to 7 wood, nothing dropped, ghost hidden',
      st.fuel.count === 7 && st.dropped === droppedFuel && st.ghost.display === 'none' && st.drag === null,
      { fuel: st.fuel, dropped: [droppedFuel, st.dropped], ghost: st.ghost });

    await setF({ fuel: 7, ore: [], output: [] });
    await setInv([[5, 'stone', 50]]);
    await middleDrag(fSel('fuel'), slotSel(5));
    st = await getState();
    check('(b) furnace fuel split refused on a different occupied inventory item: carried wood returns to the firebox (7) and the stone stack is untouched',
      st.fuel.count === 7 && eq(st.inv[5], 'stone', 50),
      { fuel: st.fuel, inv5: st.inv[5] });

    // -------- furnace middle split: ore and output -> inventory --------
    await setF({ fuel: 0, ore: [['metal_ore', 9]], output: [['charcoal', 7]] });
    await setInv([]);
    await middleDrag(fSel('ore', 0), slotSel(5));
    st = await getState();
    const oreSplit = { ore: st.ore[0], inv5: st.inv[5] };
    await middleDrag(fSel('output', 0), slotSel(6));
    st = await getState();
    check('(b) furnace ore and output middle splits: metal_ore 9 -> ore slot 5 + inventory 4; charcoal 7 -> output slot 3 + inventory 4 (ceil carried, floor kept)',
      eq(oreSplit.ore, 'metal_ore', 4) && eq(oreSplit.inv5, 'metal_ore', 5) &&
      eq(st.output[0], 'charcoal', 3) && eq(st.inv[6], 'charcoal', 4) && localTotal(st, 'metal_ore', ['inv', 'ore']) === 9 && localTotal(st, 'charcoal', ['inv', 'output']) === 7,
      { oreSplit, ore: st.ore[0], output0: st.output[0], inv6: st.inv[6] });

    // -------- inventory -> furnace middle split --------
    await setF({ fuel: 0, ore: [], output: [] });
    await setInv([[5, 'wood', 7], [6, 'metal_ore', 7]]);
    await middleDrag(slotSel(5), fSel('fuel'));
    st = await getState();
    const fuelSplitIn = { fuel: st.fuel, inv5: st.inv[5] };
    await middleDrag(slotSel(6), fSel('ore', 0));
    st = await getState();
    check('(b) inventory middle split into furnace: wood 7 -> firebox keeps 4 while inventory keeps 3; metal_ore 7 -> ore slot 4 while inventory keeps 3',
      fuelSplitIn.fuel && fuelSplitIn.fuel.count === 4 && eq(fuelSplitIn.inv5, 'wood', 3) &&
      eq(st.ore[0], 'metal_ore', 4) && eq(st.inv[6], 'metal_ore', 3),
      { fuelSplitIn, inv6: st.inv[6], ore: st.ore });

    await setF({ fuel: W - 2, ore: [], output: [] });
    await setInv([[5, 'wood', 7]]);
    await middleDrag(slotSel(5), fSel('fuel'));
    st = await getState();
    check('(b) inventory split into a nearly-full furnace firebox: only 2 of the carried 4 fit (fuel 1000), the other 2 return to the inventory source (3+2=5)',
      st.fuel.count === W && eq(st.inv[5], 'wood', 5) && localTotal(st, 'wood', ['inv', 'fuel']) === W + 5,
      { fuel: st.fuel, inv5: st.inv[5], total: localTotal(st, 'wood', ['inv', 'fuel']) });

    await setF({ fuel: 0, ore: [], output: [] });
    await setInv([[5, 'stone', 7]]);
    await middleDrag(slotSel(5), fSel('fuel'));
    st = await getState();
    check('(b) inventory split onto the furnace fuel slot refuses a non-wood item: carried stone returns to the inventory (7), firebox stays empty',
      eq(st.inv[5], 'stone', 7) && st.fuel.count === 0,
      { inv5: st.inv[5], fuel: st.fuel });

    // -------- burning furnace: authoritative 50 ms ticks during the drag --------
    // The server advances a lit furnace and broadcasts its state while the
    // carried half is still in hand. The split must publish its reduced source
    // base so a tick can never resurrect the carried half (duplicating wood);
    // cancelling/overflowing must re-publish the restored stack.
    await setF({ fuel: 7, ore: [], output: [] });
    await setInv([]);
    await ev(() => { __island.deploy.toggleFurnace(window.__probe.f, true); });
    await sleep(180);
    let burn = await getState();
    check('(b) burning-furnace setup: the lit furnace is ON and authoritative server ticks are advancing its fuel before the split',
      burn.on === true && burn.fuel.count > 5.5 && burn.fuel.count <= 7,
      { on: burn.on, fuel: burn.fuel });
    const burnBefore = burn.fuel.count;
    {
      const p = await center(fSel('fuel'));
      await page.mouse.move(p.x, p.y); await sleep(30);
      await page.mouse.down({ button: 'middle' }); await sleep(70);
      const early = await getState();
      await page.mouse.move(p.x + 42, p.y + 26, { steps: 4 }); await sleep(380);
      const late = await getState();
      const d = await center(slotSel(5));
      await page.mouse.move(d.x, d.y, { steps: 8 }); await sleep(55);
      await page.mouse.up({ button: 'middle' }); await sleep(330);
      const after = await getState();
      const carriedWood = after.inv[5] && after.inv[5].id === 'wood' ? after.inv[5].count : 0;
      const total = carriedWood + after.fuel.count;
      check('(b) burning-furnace fuel split: server ticks during the drag keep the split base (fuel drops near half, never snaps back to the unsplit stack); the carried half lands once in the inventory and total wood equals the lit firebox minus only what burned',
        early.drag && early.drag.split && early.drag.carried && early.drag.carried.id === 'wood' && early.drag.carried.count >= 3 && early.drag.carried.count <= 4 &&
        early.fuel.count < burnBefore - 1.5 && late.fuel.count < burnBefore - 1.5 && late.fuel.count > 0.5 &&
        carriedWood >= 3 && carriedWood <= 4 && after.fuel.count > 0.5 && after.fuel.count < burnBefore - 1.5 && after.on === true &&
        total <= burnBefore + 0.01 && total >= burnBefore - 3,
        { before: burnBefore, early: early.fuel, late: late.fuel, carriedEarly: early.drag && early.drag.carried, ghostEarly: early.ghost, after: { fuel: after.fuel, inv5: after.inv[5], on: after.on }, total });
    }
    await ev(() => { __island.deploy.toggleFurnace(window.__probe.f, false); });
    await sleep(150);
    await setF({ fuel: 7, ore: [], output: [] });
    await setInv([]);
    await ev(() => { __island.deploy.toggleFurnace(window.__probe.f, true); });
    await sleep(180);
    burn = await getState();
    const cancelBefore = burn.fuel.count;
    {
      const p = await center(fSel('fuel'));
      const dropped0 = burn.dropped;
      await page.mouse.move(p.x, p.y); await sleep(30);
      await page.mouse.down({ button: 'middle' }); await sleep(70);
      await page.mouse.move(OUTSIDE.x, OUTSIDE.y, { steps: 10 }); await sleep(380);
      await page.mouse.up({ button: 'middle' }); await sleep(330);
      const after = await getState();
      check('(b) burning-furnace fuel split dropped outside cancels safely: the firebox is restored to its current (burned-down) count, never duplicated above the pre-split total; nothing drops and the furnace stays lit',
        after.on === true && after.fuel.count <= cancelBefore + 0.01 && after.fuel.count >= cancelBefore - 2.5 &&
        after.dropped === dropped0 && after.ghost.display === 'none' && after.drag === null && after.inv.every((s) => !s),
        { before: cancelBefore, after: after.fuel, on: after.on, dropped: [dropped0, after.dropped], ghost: after.ghost });
    }
    await ev(() => { __island.deploy.toggleFurnace(window.__probe.f, false); });
    await sleep(150);
    // Ore split on a lit furnace: the authoritative tick advances the furnace
    // while the carried ore is in hand and must not overwrite ore[0].
    await setF({ fuel: 900, ore: [['metal_ore', 9]], output: [] });
    await setInv([]);
    await ev(() => { __island.deploy.toggleFurnace(window.__probe.f, true); });
    await sleep(160);
    {
      const p = await center(fSel('ore', 0));
      const d = await center(slotSel(5));
      await page.mouse.move(p.x, p.y); await sleep(30);
      await page.mouse.down({ button: 'middle' }); await sleep(70);
      await page.mouse.move(p.x + 40, p.y + 26, { steps: 4 }); await sleep(360);
      const late = await getState();
      await page.mouse.move(d.x, d.y, { steps: 8 }); await sleep(55);
      await page.mouse.up({ button: 'middle' }); await sleep(300);
      const after = await getState();
      check('(b) burning-furnace ore split: ore 9 -> furnace keeps 4 and the inventory carries 5, while the lit furnace keeps receiving server ticks without overwriting the split source',
        late.ore[0] && late.ore[0].id === 'metal_ore' && late.ore[0].count >= 3 && late.ore[0].count <= 4 && late.on === true &&
        after.ore[0] && after.ore[0].id === 'metal_ore' && after.ore[0].count >= 3 && after.ore[0].count <= 4 && eq(after.inv[5], 'metal_ore', 5) && after.on === true && after.ghost.display === 'none',
        { late: { ore: late.ore, fuel: late.fuel, on: late.on }, after: { ore: after.ore, fuel: after.fuel, inv5: after.inv[5], on: after.on } });
    }
    await ev(() => { __island.deploy.toggleFurnace(window.__probe.f, false); });
    await sleep(200);
    await setF({ fuel: 0, ore: [], output: [] });
    await setInv([]);
    // Closing the furnace mid-split is a cancel too.
    await setF({ fuel: 7, ore: [], output: [] });
    {
      const p = await center(fSel('fuel'));
      await page.mouse.move(p.x, p.y); await sleep(30);
      await page.mouse.down({ button: 'middle' }); await sleep(60);
      const mid = await getState();
      await page.keyboard.press('Tab'); await sleep(120);
      const closed = await getState();
      await page.mouse.up({ button: 'middle' }); await sleep(280);
      const after = await getState();
      check('(b) closing the furnace with Tab while a middle-split drag is held cancels the drag and returns the carried wood to the firebox (3+4=7, panel closed, no ghost/drag left)',
        mid.drag && mid.drag.split && mid.fuel.count === 3 && closed.open.furnace === false &&
        closed.fuel.count === 7 && after.fuel.count === 7 && after.inv.every((s) => !s) && after.ghost.display === 'none' && after.drag === null,
        { mid: { fuel: mid.fuel, drag: mid.drag && mid.drag.split }, closed: { open: closed.open.furnace, fuel: closed.fuel }, after: { fuel: after.fuel, inv: after.inv, ghost: after.ghost, drag: after.drag } });
    }

    // ===================== (b/c) backpack =====================
    if (!(await open('backpack'))) check('backpack opens for transfer tests', false, await getState());
    await setC([], 'bp', 30);
    await setInv([[0, 'wood', 400]]);
    await setC([[0, 'wood', 800]], 'bp', 30);
    await mouseDrag(slotSel(0), bpSel(0));
    st = await getState();
    check('(a) backpack merge: dragging wood 400 onto backpack wood 800 fills the backpack stack to 1000 and keeps the 200 overflow in the inventory',
      eq(st.bp[0], 'wood', W) && eq(st.inv[0], 'wood', 200) && localTotal(st, 'wood', ['inv', 'bp']) === W + 200,
      { bp0: st.bp[0], inv0: st.inv[0] });

    await setC([[0, 'wood', 500], [1, 'stone', 3]], 'bp', 30);
    await setInv([[0, 'wood', 700], [1, 'stone', 10]]);
    await shiftClick(slotSel(0));
    st = await getState();
    const bpShift1 = { bp: st.bp.slice(0, 3), inv0: st.inv[0] };
    await shiftClick(slotSel(1));
    st = await getState();
    check('(c) backpack shift-click inventory->backpack: wood 700 fills matching backpack wood 500->1000 and puts 200 in the next empty slot 2; stone 10 merges into stone 3->13',
      eq(bpShift1.bp[0], 'wood', W) && eq(bpShift1.bp[2], 'wood', 200) && bpShift1.inv0 === null &&
      eq(st.bp[1], 'stone', 13) && st.inv[1] === null,
      { bpShift1, bp: st.bp.slice(0, 3), inv1: st.inv[1] });

    const bpFull = [[0, 'wood', W]];
    for (let i = 1; i < 30; i++) bpFull.push([i, 'stone', 1]);
    await setC(bpFull, 'bp', 30);
    await setInv([[0, 'wood', 50]]);
    await shiftClick(slotSel(0));
    st = await getState();
    check('(c) backpack shift-click inventory->backpack when all 30 slots are full leaves the inventory stack untouched',
      eq(st.inv[0], 'wood', 50) && eq(st.bp[0], 'wood', W) && st.ghost.display === 'none',
      { inv0: st.inv[0], bp0: st.bp[0] });

    // Backpack -> inventory shift-click.
    const invBpFixture = [];
    for (let i = 0; i < 30; i++) invBpFixture.push([i, 'stone', 1]);
    invBpFixture[0] = [0, 'wood', W - 400];
    invBpFixture[1] = [1, null, 0];
    invBpFixture[2] = [2, null, 0];
    await setInv(invBpFixture);
    await setC([[3, 'wood', 600], [4, 'stone', 5]], 'bp', 30);
    await shiftClick(bpSel(3));
    st = await getState();
    const bpOut1 = { inv0: st.inv[0], inv1: st.inv[1], bp3: st.bp[3] };
    await shiftClick(bpSel(4));
    st = await getState();
    check('(c) backpack shift-click backpack->inventory: wood 600 fills matching inventory wood 600->1000 and puts 200 into the first empty upper slot 1; stone 5 merges into a matching stone stack; backpack slots clear',
      eq(bpOut1.inv0, 'wood', W) && eq(bpOut1.inv1, 'wood', 200) && bpOut1.bp3 === null &&
      eq(st.inv[3], 'stone', 6) && st.bp[4] === null && eq(st.inv[0], 'wood', W),
      { bpOut1, inv3: st.inv[3], bp4: st.bp[4] });

    // -------- backpack middle split --------
    await setInv([]);
    await setC([[0, 'stone', 7]], 'bp', 30);
    {
      const r = await middleDrag(bpSel(0), slotSel(5));
      check('(b) backpack middle split: backpack keeps floor(7/2)=3 stone, drag carries 4 into an empty inventory slot; mid-drag carry + click-point ghost visible',
        r.mid.ghost.display === 'block' && Math.abs(r.ghostAtClick.dx) <= 1.5 && Math.abs(r.ghostAtClick.dy) <= 1.5 &&
        r.mid.drag && r.mid.drag.split && r.mid.drag.carried && r.mid.drag.carried.id === 'stone' && r.mid.drag.carried.count === 4 &&
        eq(r.mid.bp[0], 'stone', 3) && eq(r.after.bp[0], 'stone', 3) && eq(r.after.inv[5], 'stone', 4) && r.after.ghost.display === 'none',
        { mid: { ghost: r.mid.ghost, drag: r.mid.drag, bp0: r.mid.bp[0] }, after: { bp0: r.after.bp[0], inv5: r.after.inv[5] } });
    }
    await setC([[0, 'wood', 7]], 'bp', 30);
    await setInv([[5, 'wood', W - 2]]);
    st = await getState();
    const woodBpBefore = localTotal(st, 'wood', ['inv', 'bp']);
    await middleDrag(bpSel(0), slotSel(5));
    st = await getState();
    check('(b) backpack split overflow: carried 4 only fits 2 into the target (room 2); backpack ends at 5, inventory target at 1000, total conserved',
      eq(st.bp[0], 'wood', 5) && eq(st.inv[5], 'wood', W) && localTotal(st, 'wood', ['inv', 'bp']) === woodBpBefore && woodBpBefore === W + 5,
      { bp0: st.bp[0], inv5: st.inv[5], before: woodBpBefore, after: localTotal(st, 'wood', ['inv', 'bp']) });

    await setInv([[5, 'wood', 50]]);
    await setC([[0, 'stone', 7]], 'bp', 30);
    await middleDrag(bpSel(0), slotSel(5));
    st = await getState();
    check('(b) backpack split refused on a different occupied inventory item: carried half returns to the backpack, both stacks unchanged',
      eq(st.bp[0], 'stone', 7) && eq(st.inv[5], 'wood', 50),
      { bp0: st.bp[0], inv5: st.inv[5] });

    await setInv([]);
    await setC([[0, 'stone', 7]], 'bp', 30);
    st = await getState();
    const droppedBp = st.dropped;
    await middleDrag(bpSel(0), null, { outside: true });
    st = await getState();
    check('(b) backpack split dropped outside cancels safely: stone 7 is fully back in the backpack, nothing thrown, ghost hidden',
      eq(st.bp[0], 'stone', 7) && st.dropped === droppedBp && st.ghost.display === 'none' && st.drag === null,
      { bp0: st.bp[0], dropped: [droppedBp, st.dropped], ghost: st.ghost });

    await setC([], 'bp', 30);
    await setInv([[5, 'stone', 7]]);
    await middleDrag(slotSel(5), bpSel(2));
    st = await getState();
    check('(b) inventory middle split into backpack: inventory keeps stone 3, the drag carries 4 into the empty backpack slot 2',
      eq(st.inv[5], 'stone', 3) && eq(st.bp[2], 'stone', 4) && localTotal(st, 'stone', ['inv', 'bp']) === 7,
      { inv5: st.inv[5], bp2: st.bp[2] });

    await setC([[2, 'wood', W - 2]], 'bp', 30);
    await setInv([[5, 'wood', 7]]);
    await middleDrag(slotSel(5), bpSel(2));
    st = await getState();
    check('(b) inventory split into a nearly-full same-item backpack slot: only 2 fit (1000), the other 2 return to the inventory source (3+2=5)',
      eq(st.bp[2], 'wood', W) && eq(st.inv[5], 'wood', 5) && localTotal(st, 'wood', ['inv', 'bp']) === W + 5,
      { bp2: st.bp[2], inv5: st.inv[5], total: localTotal(st, 'wood', ['inv', 'bp']) });

    await setC([[2, 'wood', 50]], 'bp', 30);
    await setInv([[5, 'stone', 7]]);
    await middleDrag(slotSel(5), bpSel(2));
    st = await getState();
    check('(b) inventory split refused on a different occupied backpack item: carried half restored to the inventory, both stacks unchanged',
      eq(st.inv[5], 'stone', 7) && eq(st.bp[2], 'wood', 50),
      { inv5: st.inv[5], bp2: st.bp[2] });

    // Closing the loot backpack mid-split cancels and returns the carried half.
    await setInv([]);
    await setC([[0, 'stone', 7]], 'bp', 30);
    {
      const p = await center(bpSel(0));
      await page.mouse.move(p.x, p.y); await sleep(30);
      await page.mouse.down({ button: 'middle' }); await sleep(60);
      const mid = await getState();
      await page.keyboard.press('Tab'); await sleep(120);
      const closed = await getState();
      await page.mouse.up({ button: 'middle' }); await sleep(280);
      const after = await getState();
      check('(b) closing the backpack with Tab while a middle-split drag is held cancels the drag and returns the carried half to the backpack (3+4=7, panel closed, no ghost/drag left)',
        mid.drag && mid.drag.split && eq(mid.bp[0], 'stone', 3) && closed.open.backpack === false &&
        eq(closed.bp[0], 'stone', 7) && eq(after.bp[0], 'stone', 7) && after.inv.every((s) => !s) && after.ghost.display === 'none' && after.drag === null,
        { mid: { bp0: mid.bp[0], drag: mid.drag && mid.drag.split }, closed: { open: closed.open.backpack, bp0: closed.bp[0] }, after: { bp0: after.bp[0], inv: after.inv, ghost: after.ghost, drag: after.drag } });
    }

    // ===================== final: no console/page errors =====================
    check('no console or page errors during the inventory/container transfer suite', logs.length === 0 && pageErrors.length === 0, { consoleErrors: logs.slice(0, 6), pageErrors: pageErrors.slice(0, 6) });
  } catch (e) {
    console.error('FATAL', e && e.stack ? e.stack : e);
    checks.push({ name: 'probe completed without a fatal exception', ok: false });
  }
  if (browser) { try { await browser.close(); } catch (e) { /* ignore */ } }
  const passed = checks.filter((c) => c.ok).length;
  console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  process.exitCode = passed === checks.length ? 0 : 1;
})();
