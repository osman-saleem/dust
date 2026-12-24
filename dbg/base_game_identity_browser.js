// Base-game prerequisites browser probe: stable ME identity + extra-tab
// players, host-local operator default, Escape-menu character rename,
// rock+torch starter kit, server-authoritative random beach respawn and the
// full real-model inventory icon audit (real Edge, own isolated server).
// Run: BASE_URL=http://localhost:8161 SHOT=1 node dbg/base_game_identity_browser.js
'use strict';
const path = require('path');
const fs = require('fs');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const ROOM = 'basegameid_' + Date.now();
const URL0 = BASE + '/index.html?room=' + ROOM;
const SHOTS = process.env.SHOT === '1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
function check(name, ok, detail) {
  checks.push(!!ok);
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined && !ok ? ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 1400); } catch (e) { return String(detail); } })() : ''));
}
async function waitOnline(page) {
  await page.waitForFunction('window.__island && window.__island.multiplayer && window.__island.multiplayer.online === true', { timeout: 90000 });
  await sleep(500);
}
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const errors = [];
  try {
    const A = await browser.newPage(); await A.setViewport({ width: 1280, height: 720 });
    A.on('console', (m) => { if (m.type() === 'error') errors.push('A: ' + m.text()); });
    A.on('pageerror', (e) => errors.push('A PAGEERROR ' + e.message));
    await A.goto(URL0, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await waitOnline(A);
    const a0 = await A.evaluate(() => {
      const isl = window.__island; const inv = isl.inventory.slots;
      return {
        id: isl.multiplayer.id, name: isl.multiplayer.name, token: isl.multiplayer.playerToken, operator: isl.multiplayer.operator,
        localToken: localStorage.getItem('dust.playerToken'), sessionToken: sessionStorage.getItem('dust.playerToken.session'),
        vm: isl.vm, selected: isl.inventory.selected,
        inv: inv.map((s, i) => s ? { i, id: s.id, count: s.count } : null).filter(Boolean),
        hotbarBg: [...document.querySelectorAll('#hotbar .slot')].map((el) => el.style.backgroundImage || ''),
        status: isl.multiplayer.stats.status,
      };
    });
    check('fresh first tab: exactly one Rock + one Torch (hotbar 0/1), nothing else, Rock selected and held',
      a0.inv.length === 2 && a0.inv[0].i === 24 && a0.inv[0].id === 'rock' && a0.inv[0].count === 1 &&
      a0.inv[1].i === 25 && a0.inv[1].id === 'torch' && a0.inv[1].count === 1 && a0.selected === 0 && a0.vm === 'rock', a0);
    check('host-local browser connection is an operator; persistent ME token stored in localStorage + sessionStorage',
      a0.operator === true && /^pt_/.test(a0.token) && a0.localToken === a0.token && a0.sessionToken === a0.token, a0);
    check('hotbar slots paint real rendered-model icon URLs (Rock/Torch data:image/png), not flat canvases',
      /^url\("data:image\/png;base64,/.test(a0.hotbarBg[0]) && /^url\("data:image\/png;base64,/.test(a0.hotbarBg[1]) && a0.hotbarBg.slice(2).every((b) => !b), a0.hotbarBg);

    // ---- Icon audit: every item is a transparent real-model render (or the authored gun/clothing PNGs) ----
    const iconAudit = await A.evaluate(async () => {
      const isl = window.__island; const items = isl.items;
      const rendered = [], guns = [], clothing = [], flat = [], broken = [];
      const dims = {};
      for (const [id, def] of Object.entries(items)) {
        if (def.wearSlot) { clothing.push(id); continue; }
        if (id === 'rifle' || id === 'uzi') { guns.push(id); continue; }
        if (def.iconKind === 'rendered-model' && def.iconModel === 'icons/' + id + '.png' && /^data:image\/png;base64,/.test(def.iconUrl || '')) {
          rendered.push(id);
          if (def.iconUrl !== (window.ITEM_RENDERED_ICON_URLS || {})[id]) broken.push(id + ':manifest');
          await new Promise((res) => { const img = new Image(); img.onload = () => { dims[id] = [img.naturalWidth, img.naturalHeight]; res(); }; img.onerror = () => { dims[id] = [0, 0]; res(); }; img.src = def.iconUrl; });
          if (dims[id][0] !== 256 || dims[id][1] !== 256) broken.push(id + ':size');
        } else flat.push(id + ':' + (def.iconKind || 'flat'));
      }
      const renderedManifest = Object.keys(window.ITEM_RENDERED_ICON_URLS || {});
      return { rendered, guns, clothing, flat, broken, dims, renderedManifest, manifestCount: renderedManifest.length,
        pngFiles: rendered.map((id) => 'icons/' + id + '.png') };
    });
    check('icon audit: 36 rendered-model items + 2 authored gun icons + 5 clothing renders; zero flat/procedural inventory icons remain',
      iconAudit.rendered.length === 36 && iconAudit.manifestCount === 36 && iconAudit.guns.length === 2 &&
      iconAudit.guns.includes('rifle') && iconAudit.guns.includes('uzi') &&
      iconAudit.clothing.length === 5 && iconAudit.flat.length === 0 && iconAudit.broken.length === 0, iconAudit);
    check('icon audit: all 36 rendered icons are 256x256 transparent PNG data URLs wired through the manifest (every new item included)',
      ['rock', 'torch', 'stone_axe', 'stone_pickaxe', 'sleeping_bag', 'tool_cupboard', 'hammer', 'metal_door', 'armored_door', 'metal', 'high_quality_metal', 'sulfur', 'charcoal', 'gunpowder', 'cloth', 'bandage', 'c4', 'berries', 'rifle_bullets', '9mm_bullets']
        .every((id) => iconAudit.rendered.includes(id)) && iconAudit.rendered.every((id) => iconAudit.dims[id] && iconAudit.dims[id][0] === 256 && iconAudit.dims[id][1] === 256),
      { missing: ['rock', 'torch', 'stone_axe', 'stone_pickaxe', 'sleeping_bag', 'tool_cupboard', 'hammer'].filter((id) => !iconAudit.rendered.includes(id)), broken: iconAudit.broken });

    // ---- Extra tab = fresh player; first tab stays ME ----
    const B = await browser.newPage(); await B.setViewport({ width: 1280, height: 720 });
    B.on('console', (m) => { if (m.type() === 'error') errors.push('B: ' + m.text()); });
    B.on('pageerror', (e) => errors.push('B PAGEERROR ' + e.message));
    await B.goto(URL0, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await waitOnline(B);
    const b0 = await B.evaluate(() => ({ id: window.__island.multiplayer.id, token: window.__island.multiplayer.playerToken, name: window.__island.multiplayer.name,
      operator: window.__island.multiplayer.operator, localToken: localStorage.getItem('dust.playerToken'), sessionToken: sessionStorage.getItem('dust.playerToken.session') }));
    check('second tab in the same browser is a NEW player with distinct id/token; localStorage ME token unchanged; still host-local operator',
      b0.id !== a0.id && b0.token !== a0.token && b0.localToken === a0.token && b0.sessionToken === b0.token && b0.operator === true, { a0, b0 });
    const aStill = await A.evaluate(() => ({ id: window.__island.multiplayer.id, token: window.__island.multiplayer.playerToken }));
    check('first tab keeps its ME identity when the extra tab joins', aStill.id === a0.id && aStill.token === a0.token, aStill);

    // ---- Rename through the real Escape/options UI ----
    await A.bringToFront(); await sleep(250);
    await A.mouse.click(640, 360); // real click -> pointer lock
    await sleep(400);
    await A.keyboard.press('Escape'); // browser-consumed Esc -> options menu
    await sleep(350);
    const opt = await A.evaluate(() => ({
      open: window.__island.optionsOpen, input: (document.getElementById('character-name-input') || {}).value,
      focus: document.activeElement && document.activeElement.id, rows: document.querySelectorAll('#options .options-row').length,
      applyDisabled: (document.getElementById('character-name-apply') || {}).disabled,
    }));
    check('Escape options opens with the rename field showing the current name (FOV still focused; 2 slider rows unchanged)',
      opt.open === true && opt.input === a0.name && opt.focus === 'fov-slider' && opt.rows === 2, opt);
    await A.evaluate(() => { const el = document.getElementById('character-name-input'); el.focus(); el.select(); });
    await A.keyboard.type('Dust Renamed');
    const beforeApply = await A.evaluate(() => ({ value: document.getElementById('character-name-input').value, disabled: document.getElementById('character-name-apply').disabled }));
    await A.evaluate(() => document.getElementById('character-name-apply').click());
    await sleep(500);
    const afterRename = await A.evaluate(() => ({ name: window.__island.multiplayer.name, id: window.__island.multiplayer.id, token: window.__island.multiplayer.playerToken,
      operator: window.__island.multiplayer.operator, status: document.getElementById('character-name-status').textContent,
      statusError: document.getElementById('character-name-status').classList.contains('error'), roster: document.getElementById('mp-players').textContent }));
    await sleep(300);
    await B.evaluate((aid) => { window.__probeAid = aid; }, a0.id);
    const bRename2 = await B.evaluate(() => {
      const isl = window.__island; const aid = window.__probeAid;
      const r = isl.multiplayer.remotePlayers.find((q) => q.id === aid);
      return { name: r ? r.name : null, hud: document.getElementById('mp-players').textContent };
    });
    check('rename via options APPLY broadcasts to other clients and updates roster/remote avatar name; status shows success',
      beforeApply.value === 'Dust Renamed' && beforeApply.disabled === false && afterRename.name === 'Dust Renamed' && afterRename.status === 'Name updated.' && !afterRename.statusError &&
      afterRename.roster.includes('Dust Renamed') && bRename2.name === 'Dust Renamed' && bRename2.hud.includes('Dust Renamed'), { beforeApply, afterRename, bRename2 });
    check('rename changes ONLY the display name: stable id, token, operator flag unchanged',
      afterRename.id === a0.id && afterRename.token === a0.token && afterRename.operator === true, afterRename);

    // Reload the first tab with a stale ?name= in the URL: identity + renamed name must resume.
    await A.goto(URL0 + '&name=Stale+Name', { waitUntil: 'domcontentloaded', timeout: 180000 });
    await waitOnline(A);
    const aReload = await A.evaluate(() => ({ id: window.__island.multiplayer.id, name: window.__island.multiplayer.name, token: window.__island.multiplayer.playerToken,
      operator: window.__island.multiplayer.operator, localToken: localStorage.getItem('dust.playerToken'), inv: window.__island.inventory.slots.map((s) => s ? s.id : null).filter(Boolean) }));
    check('first tab reload resumes the same ME id/token/operator and the renamed display name (stale ?name= does not revert it)',
      aReload.id === a0.id && aReload.token === a0.token && aReload.name === 'Dust Renamed' && aReload.operator === true && aReload.localToken === a0.token && aReload.inv.join(',') === 'rock,torch', aReload);

    // Duplicate display names allowed; ids stay distinct.
    await B.evaluate(() => window.__island.multiplayer.rename('Dust Renamed'));
    await sleep(450);
    const dup = await A.evaluate(() => {
      const isl = window.__island;
      return { a: { id: isl.multiplayer.id, name: isl.multiplayer.name }, remotes: isl.multiplayer.remotePlayers.map((r) => ({ id: r.id, name: r.name })) };
    });
    check('duplicate display names are allowed while stable ids stay distinct', dup.a.name === 'Dust Renamed' && dup.remotes.some((r) => r.id === b0.id && r.name === 'Dust Renamed'), dup);

    // Server-side rename validation through the same op path (empty / over-18 rejected).
    await A.mouse.click(640, 360); await sleep(300);
    await A.keyboard.press('Escape'); await sleep(350);
    await A.evaluate(() => { const el = document.getElementById('character-name-input'); el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); });
    const disabledEmpty = await A.evaluate(() => document.getElementById('character-name-apply').disabled);
    await A.evaluate(() => window.__island.multiplayer.rename('   '));
    await sleep(300);
    const rejEmpty = await A.evaluate(() => ({ name: window.__island.multiplayer.name, status: document.getElementById('character-name-status').textContent, err: document.getElementById('character-name-status').classList.contains('error') }));
    await A.evaluate(() => window.__island.multiplayer.rename('ThisNameIsWayTooLongForDust'));
    await sleep(300);
    const rejLong = await A.evaluate(() => ({ name: window.__island.multiplayer.name, status: document.getElementById('character-name-status').textContent, err: document.getElementById('character-name-status').classList.contains('error') }));
    check('rename validation: empty input disables APPLY; server rejects blank + over-18 names with error status and no change',
      disabledEmpty === true && rejEmpty.name === 'Dust Renamed' && rejEmpty.err === true && /empty/i.test(rejEmpty.status) && rejLong.name === 'Dust Renamed' && rejLong.err === true && /18/.test(rejLong.status), { disabledEmpty, rejEmpty, rejLong });
    await A.keyboard.press('Escape'); await sleep(300);

    // ---- Death -> random beach respawn -> fresh starter kit ----
    const deathBefore = await A.evaluate(() => {
      const isl = window.__island; const p = isl.player.pos;
      return { x: p.x, y: p.y, z: p.z, dead: isl.vitals.dead, health: isl.vitals.health };
    });
    await A.evaluate(() => window.__island.damagePlayer(999, 'probe'));
    await sleep(500);
    const death = await A.evaluate(() => ({
      dead: window.__island.vitals.dead, open: document.getElementById('death-screen').classList.contains('open'),
      bags: document.querySelectorAll('#death-bags .death-bag').length, notice: document.getElementById('death-notice').textContent,
      btn: document.getElementById('respawn-btn').textContent.trim(), btnDisabled: document.getElementById('respawn-btn').disabled,
      deathUI: window.__island.deathUI ? window.__island.deathUI.bags.length : -1,
    }));
    check('death screen opens with an empty sleeping-bag strip (player owns no bags) and an always-available random-beach button',
      death.dead === true && death.open === true && death.bags === 0 && death.btnDisabled === false && /RANDOM BEACH/i.test(death.btn) && death.deathUI === 0, death);
    if (SHOTS) await A.screenshot({ path: path.join(__dirname, 'base_game_death_random.png') });

    await A.bringToFront(); await sleep(150);
    await A.evaluate(() => document.getElementById('respawn-btn').click());
    let respawned = null;
    for (let i = 0; i < 50 && !respawned; i++) {
      await sleep(200);
      respawned = await A.evaluate(() => {
        const isl = window.__island; if (isl.vitals.dead) return null;
        const inv = isl.inventory.slots; const p = isl.player.pos;
        return { x: p.x, y: p.y, z: p.z, health: isl.vitals.health, inv: inv.map((s, i) => s ? i + ':' + s.id + 'x' + s.count : null).filter(Boolean),
          selected: isl.inventory.selected, vm: isl.vm, open: document.getElementById('death-screen').classList.contains('open') };
      });
    }
    const ground = respawned ? await A.evaluate(({ x, z }) => {
      const isl = window.__island; const h = isl.sampleTerrain(x, z);
      const len = Math.hypot(x, z) || 1; let seaDist = -1;
      for (let d = 4; d <= 160; d += 4) if (isl.sampleTerrain(x + x / len * d, z + z / len * d) < 0.2) { seaDist = d; break; }
      return { h, seaDist };
    }, { x: respawned.x, z: respawned.z }) : null;
    check('clicking the random-beach button lands the player on a dry shoreline point (server-chosen) with full vitals',
      !!respawned && respawned.health === 100 && respawned.open === false && ground && ground.h > 0.2 && Math.abs(respawned.y - ground.h) < 0.05 && ground.seaDist > 0 &&
      Math.hypot(respawned.x - deathBefore.x, respawned.z - deathBefore.z) > 50, { respawned, ground, deathBefore });
    check('death respawn is a fresh character: exactly one Rock + one Torch again, Rock slot selected/held',
      !!respawned && respawned.inv.join(',') === '24:rockx1,25:torchx1' && respawned.selected === 0 && respawned.vm === 'rock', respawned);

    // ---- Inventory + crafting UI use the rendered-model icons (real slots, screenshots) ----
    await A.evaluate(async () => {
      const isl = window.__island;
      for (const cmd of ['/give stone_axe 1', '/give stone_pickaxe 1', '/give sleeping_bag 1', '/give tool_cupboard 1', '/give hammer 1', '/give metal_door 1', '/give c4 1', '/give bandage 1', '/give cloth 50']) {
        isl.multiplayer.sendChat(cmd); await new Promise((r) => setTimeout(r, 120));
      }
    });
    for (let i = 0; i < 40; i++) { await sleep(200); const n = await A.evaluate(() => window.__island.inventory.slots.filter(Boolean).length); if (n >= 11) break; }
    await sleep(300);
    await A.mouse.click(640, 360); await sleep(250);
    await A.keyboard.press('KeyQ'); await sleep(500); // crafting menu
    const craftIcons = await A.evaluate(() => {
      const isl = window.__island;
      const icons = [], names = [];
      for (const c of isl.crafting.categories) {
        isl.crafting.setCategory(c.id);
        for (const el of document.querySelectorAll('#craft-recipes .craft-recipe-icon')) icons.push(el.style.backgroundImage || '');
        for (const el of document.querySelectorAll('#craft-recipes .craft-recipe')) names.push((el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40));
      }
      isl.crafting.setCategory('tools');
      return { open: document.getElementById('crafting-ui').classList.contains('open'), count: icons.length,
        dataUrls: icons.filter((b) => /^url\("data:image\/png/.test(b)).length,
        realRenders: icons.filter((b) => /^url\("data:image\/png/.test(b) || /icons\/(rifle|uzi)\.png/.test(b)).length,
        odd: icons.filter((b) => !(/^url\("data:image\/png/.test(b) || /icons\/(rifle|uzi)\.png/.test(b))), names };
    });
    check('crafting UI lists the new recipes (Rock, Torch, Stone Axe, Stone Pickaxe, Sleeping Bag, Tool Cupboard) with rendered-model icon backgrounds',
      craftIcons.open === true && craftIcons.count === 25 && craftIcons.realRenders === craftIcons.count &&
      ['Rock', 'Torch', 'Stone Axe', 'Stone Pickaxe', 'Sleeping Bag', 'Tool Cupboard'].every((n) => craftIcons.names.some((t) => t.includes(n))), craftIcons);
    if (SHOTS) await A.screenshot({ path: path.join(__dirname, 'base_game_crafting_tools.png') });
    await A.keyboard.press('Tab'); await sleep(500); // crafting -> inventory
    const invUI = await A.evaluate(() => {
      const isl = window.__island; const slots = [...document.querySelectorAll('#inv-upper .slot, #hotbar .slot')];
      const withBg = slots.filter((el) => /url\("data:image\/png/.test(el.style.backgroundImage || ''));
      const items = isl.inventory.slots.map((s, i) => s ? { i, id: s.id } : null).filter(Boolean);
      return { open: isl.inventory.open, items: items.map((s) => s.id), painted: withBg.length, itemCount: items.length,
        chat: isl.multiplayer.chat.messages.slice(-4).map((m) => m.text), grants: isl.commands.inventoryGrants,
        nonPng: slots.filter((el, i) => isl.inventory.slots[i] && !/url\("data:image\/png/.test(el.style.backgroundImage || '')).length };
    });
    check('open inventory paints every occupied slot with a rendered PNG icon (new + converted items; no flat icons)',
      invUI.open === true && invUI.itemCount === invUI.painted && invUI.nonPng === 0 &&
      ['rock', 'torch', 'stone_axe', 'stone_pickaxe', 'sleeping_bag', 'tool_cupboard', 'hammer', 'metal_door', 'c4', 'bandage', 'cloth'].every((id) => invUI.items.includes(id)), invUI);
    if (SHOTS) await A.screenshot({ path: path.join(__dirname, 'base_game_inventory_icons.png') });

    check('no browser console/page errors during identity, rename, respawn and icon audit', errors.length === 0, errors.slice(0, 8));
  } catch (e) {
    check('probe completed without exception: ' + (e && e.message), false);
  } finally {
    await browser.close();
  }
  const passed = checks.filter(Boolean).length;
  console.log('SUMMARY ' + passed + '/' + checks.length + (passed === checks.length ? ' ALL PASS' : ' FAILURES'));
  process.exit(passed === checks.length ? 0 : 1);
})();
