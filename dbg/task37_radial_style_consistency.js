// Task 37 regression probe: every radial shares the building wheel's design.
// The furnace and code-lock radials must reuse its cream ring, dark glass hub,
// red picture glyphs and red selected tab with white glyphs. Run:
// node dbg/task37_radial_style_consistency.js (expects http://localhost:8021).
const puppeteer = require('./virtual_input');
const { grantLegacyKit } = require('./probe_kit');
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
  await page.goto(`${BASE}/index.html?room=radialstyle_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.build && window.__island.deploy && window.__island.multiplayer.online === true', { timeout: 60000 });
  await sleep(350);
  // Base-game handoff: restore the historical 20-stack starter kit (build plan
  // and all deployables) as an explicit fixture for the radial style probe.
  await grantLegacyKit(page);
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail) : '')); };
  const d = await page.evaluate(() => {
    const cs = (sel) => getComputedStyle(document.querySelector(sel));
    const pick = (s, extra = {}) => ({ background: s.backgroundImage, backgroundColour: s.backgroundColor, shadow: s.boxShadow, border: s.borderTopWidth + ' ' + s.borderTopStyle + ' ' + s.borderTopColor, radius: s.borderRadius, width: s.width, height: s.height, colour: s.color, clip: s.clipPath, ...extra });
    const ref = { ring: pick(cs('#radialfx .ring')), hub: pick(cs('#radialfx .hub')), icon: cs('#radialfx .hub .ic svg').color,
      choiceColour: cs('#radial .wedge .ic svg').color, choiceIcon: cs('#radial .wedge .ic svg').width,
      plate: pick(cs('#radial .wedge .plate')) };
    const fAction = document.getElementById('furnace-radial-fr-action'), fPickup = document.getElementById('furnace-radial-fr-pickup');
    const unselected = { furnace: cs('#furnace-radial-fr-action').color, lock: cs('#lock-radial .lr-option[data-lock-action="knock"]').color };
    const unselectedStyle = { furnace: pick(cs('#furnace-radial-fr-action')), lock: pick(cs('#lock-radial .lr-option[data-lock-action="knock"]')) };
    const fOption = fAction; fOption.classList.add('hi'); fPickup.classList.add('hi');
    const lOption = document.querySelector('#lock-radial .lr-option[data-lock-action="knock"]'); lOption.classList.add('hi');
    const parts = {
      furnace: { ring: pick(cs('#furnace-radial .fr-ring')), hub: pick(cs('#furnace-radial .fr-hub')), icon: cs('#furnace-radial .fr-hub svg').color, choiceColour: unselected.furnace, baseChoice: unselectedStyle.furnace, choice: pick(cs('#furnace-radial .fr-option.hi')), glyph: cs('#furnace-radial .fr-option .fr-ic svg').width },
      lock: { ring: pick(cs('#lock-radial .lr-ring')), hub: pick(cs('#lock-radial .lr-hub')), icon: cs('#lock-radial .lr-hub svg').color, choiceColour: unselected.lock, baseChoice: unselectedStyle.lock, choice: pick(cs('#lock-radial .lr-option.hi')), glyph: cs('#lock-radial .lr-option .lr-ic svg').width },
    };
    fOption.classList.remove('hi'); fPickup.classList.remove('hi'); lOption.classList.remove('hi');
    return { ref, parts };
  });
  const same = (a, b) => a === b;
  for (const [name, p] of Object.entries(d.parts)) {
    const r = d.ref;
    check(`${name} radial reuses the building wheel's exact cream ring material, 760 px circle and shadow`, same(p.ring.background, r.ring.background) && same(p.ring.shadow, r.ring.shadow) && p.ring.width === '760px' && p.ring.height === '760px' && p.ring.radius === '50%' && same(p.ring.border, r.ring.border), { ring: p.ring });
    check(`${name} radial reuses the building wheel's exact dark translucent glass hub, 400 px circle and shadow`, same(p.hub.backgroundColour, r.hub.backgroundColour) && same(p.hub.shadow, r.hub.shadow) && p.hub.width === '400px' && p.hub.height === '400px' && p.hub.radius === '50%' && !/gradient/.test(p.hub.background), { hub: p.hub });
    check(`${name} radial uses the building wheel's red glyphs and transparent unselected choices on the paper ring`, same(p.icon, r.icon) && same(p.choiceColour, r.choiceColour) && p.baseChoice.backgroundColour === 'rgba(0, 0, 0, 0)' && p.baseChoice.background === 'none', { icon: p.icon, referenceIcon: r.icon, choiceColour: p.choiceColour, choiceBackground: p.baseChoice.backgroundColour, choiceBackgroundImage: p.baseChoice.background });
    check(`${name} radial highlights its choice with the building wheel's red tab, white glyphs and identical clip shape/shadow`, same(p.choice.background, r.plate.background) && same(p.choice.clip, r.plate.clip) && same(p.choice.shadow, r.plate.shadow) && p.choice.radius === r.plate.radius && same(p.choice.colour, 'rgb(255, 255, 255)'), { choice: { background: p.choice.background, clip: p.choice.clip, colour: p.choice.colour, radius: p.choice.radius, shadow: p.choice.shadow }, reference: { background: r.plate.background, clip: r.plate.clip, radius: r.plate.radius, shadow: r.plate.shadow } });
  }
  check('the original building wheel still uses its reference cream/glass/red design', /rgb\(247, 240, 227\)/.test(d.ref.ring.background) && d.ref.hub.backgroundColour === 'rgba(20, 27, 35, 0.78)' && d.ref.icon === 'rgb(226, 87, 75)' && d.ref.choiceColour === 'rgb(201, 64, 58)', { ring: d.ref.ring.background, hub: d.ref.hub.backgroundColour, icon: d.ref.icon, choice: d.ref.choiceColour });
  check('no page errors', errs.length === 0, errs);
  const pass = checks.filter(Boolean).length;
  console.log((pass === checks.length ? 'ALL PASS ' : 'FAILED ') + pass + '/' + checks.length);
  process.exitCode = pass === checks.length ? 0 : 1;
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
