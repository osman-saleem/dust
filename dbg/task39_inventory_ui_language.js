// Task 39 regression probe: every functional UI uses the inventory design
// language (neutral translucent flat panels, square transparent slots, white
// sans-serif headings) while the vitals bars keep their original styling.
// Run: node dbg/task39_inventory_ui_language.js (expects http://localhost:8021).
const puppeteer = require('./virtual_input');
const path = require('path');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(`${BASE}/index.html?room=uilang_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.inventory && window.__island.multiplayer.online === true', { timeout: 60000 });
  await sleep(350);
  const d = await page.evaluate(() => {
    const cs = (sel) => getComputedStyle(document.querySelector(sel));
    const pick = (sel) => { const s = cs(sel); return { bg: s.backgroundColor, img: s.backgroundImage, radius: s.borderRadius, width: s.width, height: s.height, shadow: s.boxShadow, borderWidth: s.borderTopWidth, borderStyle: s.borderTopStyle, colour: s.color, font: s.fontFamily, weight: s.fontWeight }; };
    return {
      slot: pick('#hotbar .slot:not(.sel)'), furnacePanel: pick('.furnace-panel'), furnaceTitle: pick('.furnace-title'), furnaceSlots: [...document.querySelectorAll('.furnace-slot')].map((e) => { const s = getComputedStyle(e); return { bg: s.backgroundColor, img: s.backgroundImage, radius: s.borderRadius, width: s.width, height: s.height, shadow: s.boxShadow }; }),
      furnaceBtn: pick('#furnace-toggle'), backpackPanel: pick('.backpack-panel'), backpackTitle: pick('.backpack-title'), backpackSlots: [...document.querySelectorAll('.backpack-slot')].map((e) => { const s = getComputedStyle(e); return { bg: s.backgroundColor, img: s.backgroundImage, radius: s.borderRadius, width: s.width, height: s.height, shadow: s.boxShadow }; }).filter((s) => s.img === 'none').slice(0, 3),
      padPanel: pick('.codepad-panel'), padTitle: pick('.codepad-panel h2'), digits: [...document.querySelectorAll('.codepad-digit')].map((e) => { const s = getComputedStyle(e); return { bg: s.backgroundColor, img: s.backgroundImage, radius: s.borderRadius, width: s.width, height: s.height, shadow: s.boxShadow }; }), keys: [...document.querySelectorAll('.codepad-key')].slice(0, 3).map((e) => { const s = getComputedStyle(e); return { bg: s.backgroundColor, img: s.backgroundImage, radius: s.borderRadius, width: s.width, height: s.height, shadow: s.boxShadow }; }), submit: pick('#codepad-submit'), options: pick('.options-panel'), death: pick('#death-screen'), respawn: pick('#respawn-btn'),
      health: cs('.vital[data-vital="health"] .vital-fill').backgroundImage, water: cs('.vital[data-vital="water"] .vital-fill').backgroundImage, hunger: cs('.vital[data-vital="hunger"] .vital-fill').backgroundImage, vitalsDisplay: cs('#vitals').display,
    };
  });
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail) : '')); };
  const flatSquare = (s) => s.radius === '0px' && s.width === s.height && s.img === 'none' && /rgba\(225, 228, 228, 0\.(16|2|20|22)\)/.test(s.bg) && (s.shadow === 'none' || /^rgba\(0, 0, 0, 0\) 0px 0px 0px 0px( inset)?$/.test(s.shadow));
  const plainPanel = (s, bg) => s.img === 'none' && bg.test(s.bg) && s.radius === '0px';
  check('inventory and hotbar slots are plain square translucent lighter squares with no rounded chrome or glow', d.slot.radius === '0px' && d.slot.width === '104px' && d.slot.height === '104px' && d.slot.bg === 'rgba(225, 228, 228, 0.2)' && d.slot.shadow === 'none', d.slot);
  check('furnace panel is a plain neutral translucent sheet with white sans-serif heading and flat square controls', plainPanel(d.furnacePanel, /^rgba\(23, 26, 29, 0\.82\)$/) && /system-ui|Segoe UI/.test(d.furnaceTitle.font) && /rgb\(255, 255, 255\)/.test(d.furnaceTitle.colour) && d.furnacePanel.shadow !== 'none' && plainPanel(d.furnaceBtn, /^rgba\(255, 255, 255, 0\.(16|12|24)\)$/), { panel: d.furnacePanel, title: d.furnaceTitle, btn: d.furnaceBtn });
  check('all six furnace workbench slots (fuel, two ore, three output) are equal flat compact squares with the exact same brighter translucent fill as inventory slots, no brown/teal gradients or inset bevel', d.furnaceSlots.length === 6 && d.furnaceSlots.every((s) => flatSquare(s) && s.width === '62px' && s.height === '62px' && s.bg === d.slot.bg && s.shadow === 'none'), d.furnaceSlots);
  check('death backpack reuses the same neutral panel, sans title and compact square translucent side-slot style as the inventory', plainPanel(d.backpackPanel, /^rgba\(23, 26, 29, 0\.82\)$/) && /Segoe UI|system-ui/.test(d.backpackTitle.font) && d.backpackSlots.length === 3 && d.backpackSlots.every((s) => flatSquare(s) && s.bg === d.slot.bg && parseFloat(s.width) >= 24 && s.shadow === 'none'), { panel: d.backpackPanel, title: d.backpackTitle, slots: d.backpackSlots });
  check('code-lock keypad panel is the same neutral translucent sheet with plain white sans heading, not a teal rounded card', plainPanel(d.padPanel, /^rgba\(23, 26, 29, 0\.84\)$/) && /Segoe UI|system-ui/.test(d.padTitle.font) && d.padTitle.colour === 'rgb(255, 255, 255)' && d.padPanel.width === '342px', d.padPanel);
  check('code-lock display cells and keypad keys are perfect 64 px squares with transparent neutral fill, zero radius and no gradients/bevels', d.digits.length === 4 && d.digits.every((s) => flatSquare(s) && s.width === '64px' && s.height === '64px' && s.shadow === 'none') && d.keys.length === 3 && d.keys.every((s) => flatSquare(s) && s.width === '64px' && s.height === '64px' && s.shadow === 'none'), { digits: d.digits, keys: d.keys });
  check('code-lock ENTER uses the same plain translucent square-edged button language, not a glowing gradient', d.submit.radius === '0px' && d.submit.img === 'none' && d.submit.width === '212px' && d.submit.height === '56px' && d.submit.bg === 'rgba(235, 238, 240, 0.22)' && d.submit.shadow === 'none', d.submit);
  check('options, death and respawn dialogs share the neutral translucent flat styling', plainPanel(d.options, /^rgba\(23, 26, 29, 0\.84\)$/) && plainPanel(d.death, /^rgba\(8, 10, 12, 0\.68\)$/) && d.death.font.includes('system-ui') && d.respawn.radius === '0px' && d.respawn.img === 'none' && d.respawn.bg === 'rgba(235, 238, 240, 0.2)' && d.respawn.shadow === 'none', { options: d.options, death: d.death, respawn: d.respawn });
  check('health, water and hunger HUD bars keep their original lime/blue/orange gradient fills', /rgba?\(154, 201, 61/.test(d.health) && /rgba?\(68, 151, 215/.test(d.water) && /rgba?\(220, 125, 72/.test(d.hunger) && d.vitalsDisplay !== 'none', { health: d.health, water: d.water, hunger: d.hunger });
  check('no page errors', errs.length === 0, errs);
  if (process.env.SHOT) {
    // Capture the real inventory/furnace/codepad combinations via their probes;
    // this probe adds a standalone open inventory screenshot for review.
    await page.mouse.click(640, 360); await sleep(500); await page.keyboard.press('Tab'); await sleep(550);
    await page.screenshot({ path: path.join(__dirname, 'task39_inventory_ui.png') });
  }
  const pass = checks.filter(Boolean).length;
  console.log((pass === checks.length ? 'ALL PASS ' : 'FAILED ') + pass + '/' + checks.length);
  process.exitCode = pass === checks.length ? 0 : 1;
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
