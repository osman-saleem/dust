// Hotbar drag/drop viewmodel sync regression. Real mouse drag of upper
// inventory items onto the currently selected hotbar stack, to other slots and
// back out must keep the held viewmodel equal to the selected slot. Also
// covers dragging the selected non-gun stack out into a world drop.
// Run with fresh project server: SHOT=1 node dbg/task66_hotbar_swap.js
'use strict';
const path = require('path');
const puppeteer = require('./virtual_input');
const { grantLegacyKit } = require('./probe_kit');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1800) : '')); };
  let browser; const errs = [];
  try {
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    await page.goto(`${BASE}/index.html?room=hotbarswap_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.multiplayer.online === true', { timeout: 120000 }); await sleep(650);
    // Base-game handoff: restore the historical 20-stack starter kit (axe in
    // hotbar 1, build plan in hotbar 2, furnace stack in upper slot 1, ...) as
    // an explicit fixture for this hotbar drag/swap probe.
    await grantLegacyKit(page);
    await page.mouse.click(640, 360); await sleep(450);
    const ev = (fn, ...args) => page.evaluate(fn, ...args);
    await page.keyboard.press('Tab'); await sleep(300);
    const start = await ev(() => { const I=__island; return { open:I.inventory.open,selected:I.inventory.selected,vm:I.vm,visible:I.vmGroup.visible,slots:[...Array(7)].map((_,k)=>I.inventory.slots[24+k]&&{id:I.inventory.slots[24+k].id,count:I.inventory.slots[24+k].count}) }; });
    check('inventory opens on the real Tab key with axe selected in hotbar1 and the actual axe viewmodel visible', start.open && start.selected === 0 && start.vm === 'axe' && start.visible && start.slots[0].id === 'axe', start);

    const state = () => ev(() => { const I=__island,inv=I.inventory.slots,item=inv[24+I.inventory.selected]; const m=I.vmGroup.children[0]; return { selected:I.inventory.selected, vm:I.vm, visible:I.vmGroup.visible, hasModel:!!m, vmItemMatches:item ? I.vm === item.id : I.vm === null, hotbar:inv.slice(24,30).map((s)=>s&&{id:s.id,count:s.count}), upper:{0:inv[0]&&{...inv[0]},1:inv[1]&&{...inv[1]},9:inv[9]&&{...inv[9]},10:inv[10]&&{...inv[10]}}, open:I.inventory.open, dropped:I.inventory.dropped.map((d)=>({id:d.id,count:d.count})), build:I.build.mode }; });
    const drag = async (fromSel, toSel) => {
      const a = await page.$eval(fromSel, (e) => { const r=e.getBoundingClientRect(); return { x:r.left+r.width/2, y:r.top+r.height/2 }; });
      const b = typeof toSel === 'string' ? await page.$eval(toSel, (e) => { const r=e.getBoundingClientRect(); return { x:r.left+r.width/2,y:r.top+r.height/2 }; }) : toSel;
      await page.mouse.move(a.x,a.y); await page.mouse.down(); await sleep(55);
      await page.mouse.move((a.x+b.x)/2,(a.y+b.y)/2,{steps:6}); await sleep(50);
      await page.mouse.move(b.x,b.y,{steps:6}); await sleep(70); await page.mouse.up(); await sleep(240);
    };
    const upper = (i) => `#inv-upper .slot[data-slot="${i}"]`, home = (i) => `#hotbar .slot[data-slot="${24+i}"]`;

    // BUG: drag furnace over the currently held axe in selected hotbar1.
    await drag(upper(1), home(0)); let s = await state();
    check('dragging upper furnace stack onto currently held hotbar1 axe replaces the held axe viewmodel with the furnace now in that slot', s.selected === 0 && s.hotbar[0].id === 'furnace' && s.hotbar[0].count === 6 && s.upper[1].id === 'axe' && s.vm === 'furnace' && s.vmItemMatches && s.visible && s.hasModel, s);
    if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task66_hotbar_furnace_swapped.png') });

    // Switch to another hotbar slot and verify the swapped-away axe/furnace are not still in hand.
    await page.keyboard.press('Digit2'); await sleep(250); s = await state();
    check('after Digit2 the real held model becomes the building plan in slot2 (not the old furnace/axe)', s.selected === 1 && s.vm === 'build_plan' && s.vmItemMatches && s.visible && s.build === 'build', s);

    // Clear the two starter-garment slots so addItem puts a fresh wood stack
    // in upper slot9 (with slot10 empty for the later drag), then test swaps.
    await ev(() => { __island.inventory.slots[9] = null; __island.inventory.slots[10] = null; __island.addItem('wood', 20); renderSlots(); }); await sleep(120);
    const woodPos = await ev(() => ({slot:__island.inventory.slots[9]?.id}));
    check('test fixture wood stack landed in first upper slot9 while inventory is open', woodPos.slot === 'wood', woodPos);
    await drag(upper(9), home(1)); s = await state();
    check('dragging wood onto the currently held hotbar2 building plan makes the wood bundle the held model immediately (no stale blueprint) and exits build mode', s.selected === 1 && s.hotbar[1].id === 'wood' && s.hotbar[1].count === 20 && s.upper[9].id === 'build_plan' && s.vm === 'wood' && s.vmItemMatches && s.visible && s.hasModel && !s.build, s);
    if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, 'task66_hotbar_wood_swapped.png') });

    // Drag the currently held wood stack away to upper slot9: blueprint returns to hand.
    await drag(home(1), upper(9)); s = await state();
    check('dragging the currently held hotbar2 wood away to upper slot9 returns the held model to the building plan swapped back into slot2', s.selected === 1 && s.hotbar[1].id === 'build_plan' && s.upper[9].id === 'wood' && s.upper[9].count === 20 && s.vm === 'build_plan' && s.vmItemMatches && s.visible && s.build === 'build', s);

    // Emptying the selected slot by moving plan to empty upper10 hides viewmodel + exits build mode.
    await drag(home(1), upper(10)); s = await state();
    check('dragging the held building-plan stack to empty upper slot10 leaves selected hotbar2 empty, hides its viewmodel and leaves build mode', s.hotbar[1] === null && s.upper[10].id === 'build_plan' && s.vm === null && !s.visible && s.vmItemMatches && !s.build, s);

    // Nonselected hotbar swap must not disturb the held furnace (slot1).
    await page.keyboard.press('Digit1'); await sleep(250); s = await state();
    const beforeNon = s;
    await drag(upper(9), home(2)); s = await state();
    check('dragging upper wood onto a non-selected hotbar3 slot swaps wood/bow in storage without disturbing the held furnace or selected slot1', beforeNon.vm === 'furnace' && s.selected === 0 && s.hotbar[0].id === 'furnace' && s.hotbar[2].id === 'wood' && s.upper[9].id === 'bow' && s.vm === 'furnace' && s.vmItemMatches && s.visible, { before:{vm:beforeNon.vm,hotbar:beforeNon.hotbar}, after:s });

    // Select the wood slot3 and drag the actual held non-gun stack outside UI:
    // ordinary world drop path must also clear the old hand model.
    await page.keyboard.press('Digit3'); await sleep(250); const heldWood = await state();
    await drag(home(2), { x:1100, y:450 }); s = await state();
    check('dragging the currently held non-gun wood stack out to the world drops all 20 wood and clears the stale hand viewmodel (same class of ghost-item bug)', heldWood.selected === 2 && heldWood.vm === 'wood' && heldWood.visible && s.selected === 2 && s.hotbar[2] === null && s.vm === null && !s.visible && s.dropped.some((d)=>d.id === 'wood' && d.count === 20), { heldWood:{selected:heldWood.selected,vm:heldWood.vm}, after:s });
    check('no page or console errors during actual mouse drag swaps, hotbar switches and world drop', errs.length === 0, errs.slice(0, 5));
  } catch (e) { console.error('FATAL', e); checks.push(false); }
  if (browser) await browser.close();
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length); process.exitCode = passed === checks.length ? 0 : 1;
})();
