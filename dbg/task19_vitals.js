// Task 19 regression probe: bottom-right health / water / hunger vitals HUD.
// Verifies the reference-style bars, live health damage on the HUD, fixed
// water/hunger at 100, death and RESPAWN handling, and multiplayer vitals sync.
// Run: SHOT=1 node dbg/task19_vitals.js   (expects http://localhost:8021)
const path = require('path');
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const room = 'vitals_' + Date.now();
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok });
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 1800); } catch (e) { return String(detail); } })() : ''));
  };
  const allErrs = [];
  async function mk(name) {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720 });
    const errs = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    await page.goto(`${BASE}/index.html?room=${room}&name=${name}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.multiplayer && window.__island.vitals', { timeout: 60000 });
    await page.waitForFunction('window.__island.multiplayer.online === true', { timeout: 15000 });
    await sleep(450);
    const p = { page, errs, name };
    allErrs.push(errs);
    return p;
  }
  const front = async (p, ms = 280) => {
    await p.page.bringToFront();
    await p.page.waitForFunction(() => document.visibilityState === 'visible', { timeout: 1800 }).catch(() => {});
    await sleep(ms);
  };
  const ev = (p, fn, ...args) => p.page.evaluate(fn, ...args);
  const state = (p) => p.page.evaluate(() => {
    const isl = window.__island;
    const round = (v) => Math.round(v * 100) / 100;
    const rect = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: round(r.x), y: round(r.y), left: round(r.left), top: round(r.top), right: round(r.right), bottom: round(r.bottom), width: round(r.width), height: round(r.height) };
    };
    const bars = [...document.querySelectorAll('#vitals .vital')].map((el) => {
      const fill = el.querySelector('.vital-fill');
      const vr = el.getBoundingClientRect(), fr = fill.getBoundingClientRect();
      const icon = el.querySelector('.vital-icon'), svg = el.querySelector('.vital-icon svg');
      return {
        key: el.dataset.vital || '', id: el.id, label: el.getAttribute('aria-label'), role: el.getAttribute('role'),
        now: Number(el.getAttribute('aria-valuenow')), text: el.getAttribute('aria-valuetext'),
        min: el.getAttribute('aria-valuemin'), max: el.getAttribute('aria-valuemax'), dataValue: Number(el.dataset.value),
        width: round(vr.width), height: round(vr.height), fillWidth: round(fr.width),
        ratio: vr.width > 0 ? Math.round(fr.width / vr.width * 10000) / 10000 : 0,
        background: getComputedStyle(fill).backgroundImage, iconSvg: svg ? svg.tagName.toLowerCase() : '',
        iconRect: rect(icon), iconInside: !!icon && icon.getBoundingClientRect().left >= vr.left && icon.getBoundingClientRect().right <= vr.right,
        hit: el.classList.contains('hit'), critical: el.classList.contains('critical'),
      };
    });
    const deathEl = document.getElementById('death-screen'), ds = getComputedStyle(deathEl);
    return {
      viewport: { w: innerWidth, h: innerHeight },
      id: isl.multiplayer.id, online: isl.multiplayer.online,
      vitals: isl.vitals,
      bars, vitalsRect: rect(document.getElementById('vitals')), hotbarRect: rect(document.getElementById('hotbar')),
      vitalsDisplay: getComputedStyle(document.getElementById('vitals')).display,
      death: {
        exists: !!deathEl, open: deathEl.classList.contains('open'), ariaHidden: deathEl.getAttribute('aria-hidden'),
        visibility: ds.visibility, opacity: Number(ds.opacity), pointerEvents: ds.pointerEvents,
        focused: document.activeElement === document.getElementById('respawn-btn'),
        message: document.getElementById('death-message').textContent,
        title: document.getElementById('death-title').textContent,
      },
      locked: document.pointerLockElement === isl.renderer.domElement,
      soft: document.body.classList.contains('soft-locked'), cursor: getComputedStyle(document.body).cursor,
      crosshair: getComputedStyle(document.getElementById('crosshair')).display,
      overlay: getComputedStyle(document.getElementById('overlay')).display,
      optionsOpen: isl.optionsOpen, invOpen: isl.inventory.open,
      started: isl.started, pos: isl.player.pos.toArray(), onGround: isl.onGround,
      keysDown: Object.keys(isl.keys).filter((k) => isl.keys[k]),
      remote: isl.multiplayer.remotePlayers.map((r) => ({ id: r.id, name: r.name, ready: r.ready, health: r.health, hunger: r.hunger, water: r.water, alive: r.alive })),
    };
  });
  const ensureControl = async (p) => {
    await front(p);
    let s = await state(p);
    if (s.death.open) return s;
    if (s.optionsOpen) { await p.page.keyboard.press('Escape'); await sleep(650); s = await state(p); }
    if (!s.locked) { await p.page.mouse.click(640, 360); await sleep(750); }
    await sleep(150);
    return state(p);
  };
  const shot = async (p, name) => { if (process.env.SHOT) await p.page.screenshot({ path: path.join(__dirname, name) }); };
  const rgbOf = (css) => {
    const m = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/.exec(css || '');
    return m ? { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] === undefined ? 1 : Number(m[4]) } : null;
  };
  const hueOf = (c) => {
    const r = c.r / 255, g = c.g / 255, b = c.b / 255, mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    if (!d) return 0;
    let h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return (h * 60 + 360) % 360;
  };
  const inside = (p, t = 0.02) => Math.abs(p - t) <= t;
  const aliveRemote = (list, name) => list.find((r) => r.name === name);
  // Hunger and water are now live (task63). Before/after combat and respawn
  // they should stay near full and equal, and continue draining slowly rather
  // than snapping to a frozen 100. These helpers test that intended behavior
  // without weakening any health/damage/death assertion.
  const nearFull = (v) => typeof v === 'number' && v > 99.3 && v <= 100;
  const barsMatch = (bars, vitals) => bars.every((b, i) => {
    const raw = [vitals.health, vitals.water, vitals.hunger][['health', 'water', 'hunger'].indexOf(b.key)];
    return Math.abs(b.ratio - raw / 100) < .008 && Math.abs(b.now - Math.round(raw * 10) / 10) < .051 && b.text === Math.round(raw) + ' out of 100';
  });

  const A = await mk('Alice');
  const B = await mk('Bob');
  let sa = await ensureControl(A);
  let sb = await ensureControl(B);
  sa = await ensureControl(A);
  const spawn0 = sa.pos.slice();

  // ---------- structure, appearance and placement ----------
  const keys = sa.bars.map((b) => b.key);
  check('vitals HUD is visible with exactly three labelled progress bars in health, water, hunger order',
    sa.vitalsDisplay === 'flex' && sa.bars.length === 3 && keys.join(',') === 'health,water,hunger' &&
    sa.bars.every((b) => b.role === 'progressbar' && b.min === '0' && b.max === '100' && b.label && b.label.toLowerCase() === b.key),
    { display: sa.vitalsDisplay, keys, bars: sa.bars.map((b) => ({ key: b.key, label: b.label, role: b.role, min: b.min, max: b.max })) });

  const vr = sa.vitalsRect, vp = sa.viewport, hr = sa.hotbarRect;
  const rightGap = vp.w - vr.right, bottomGap = vp.h - vr.bottom;
  check('vitals sit in the bottom-right corner, fully on screen and clear of the centred hotbar',
    rightGap >= 16 && rightGap <= 28 && bottomGap >= 20 && bottomGap <= 28 &&
    vr.x + vr.width <= vp.w && vr.bottom <= vp.h && vr.left > vp.w / 2 && hr.right < vr.left,
    { viewport: vp, vitals: vr, hotbar: hr, rightGap: Math.round(rightGap * 100) / 100, bottomGap: Math.round(bottomGap * 100) / 100 });

  const wt = Math.max(...sa.bars.map((b) => b.width)) - Math.min(...sa.bars.map((b) => b.width));
  const gapsOk = sa.bars.every((b) => Math.abs(b.width - sa.bars[0].width) < 0.1 && b.height >= 27 && b.height <= 34 && b.width >= 200 && b.width <= 260);
  const rowGap = sa.bars.length === 3 ? Math.round((sa.bars[2].iconRect.y - sa.bars[1].iconRect.y) * 100) / 100 : 0;
  check('all three bars are equal-width slim rounded strips stacked tightly with the reference proportions',
    gapsOk && wt < 0.11 && rowGap > 27 && rowGap < 42 && sa.bars[0].iconRect.width >= 16 && sa.bars[0].iconRect.width <= 22 &&
    sa.bars.every((b) => b.iconInside && b.iconSvg === 'svg'),
    { bars: sa.bars.map((b) => ({ key: b.key, w: b.width, h: b.height, x: b.iconRect.x, y: b.iconRect.y, iw: b.iconRect.width, ih: b.iconRect.height, inside: b.iconInside })), rowGap });

  const cols = sa.bars.map((b) => ({ key: b.key, rgb: rgbOf(b.background), raw: b.background.slice(0, 150) }));
  const [hc, wc, fc] = cols;
  const healthHue = hc.rgb ? hueOf(hc.rgb) : -1, waterHue = wc.rgb ? hueOf(wc.rgb) : -1, hungerHue = fc.rgb ? hueOf(fc.rgb) : -1;
  const translucent = [hc, wc, fc].every((c) => c.rgb && c.rgb.a > 0.78 && c.rgb.a < 0.98);
  check('bars follow the reference palette: translucent lime health, blue water and orange hunger with pale icons',
    !!hc.rgb && !!wc.rgb && !!fc.rgb && translucent &&
    healthHue >= 60 && healthHue <= 105 && hc.rgb.g > hc.rgb.r && hc.rgb.g > hc.rgb.b &&
    waterHue >= 180 && waterHue <= 230 && wc.rgb.b > wc.rgb.g && wc.rgb.g > wc.rgb.r &&
    hungerHue >= 10 && hungerHue <= 42 && fc.rgb.r > fc.rgb.g && fc.rgb.g > fc.rgb.b,
    { colors: cols, hues: { health: Math.round(healthHue), water: Math.round(waterHue), hunger: Math.round(hungerHue) } });

  check('every vital starts at 100/100 (hunger/water now draining subtly) with matching bars and accessible values',
    sa.vitals.health === 100 && nearFull(sa.vitals.hunger) && nearFull(sa.vitals.water) && Math.abs(sa.vitals.hunger-sa.vitals.water)<.02 && sa.vitals.maxHealth === 100 &&
    sa.vitals.maxHunger === 100 && sa.vitals.maxWater === 100 && sa.vitals.alive === true && sa.vitals.dead === false &&
    barsMatch(sa.bars, sa.vitals) && sa.bars.every((b) => b.now === 100 && b.dataValue === 100 && /100 out of 100/.test(b.text) && !b.hit && !b.critical),
    { vitals: sa.vitals, bars: sa.bars.map((b) => ({ key: b.key, now: b.now, ratio: b.ratio, text: b.text })) });

  const remA0 = aliveRemote(sb.remote, 'Alice');
  check('the room sees the new player at full vitals over the existing player state stream',
    !!remA0 && remA0.health === 100 && nearFull(remA0.hunger) && nearFull(remA0.water) && Math.abs(remA0.hunger-remA0.water)<.02 && remA0.alive === true, sb.remote);

  // ---------- movement must not drain hunger or water ----------
  await ensureControl(A);
  await A.page.keyboard.down('KeyW'); await sleep(650);
  await A.page.keyboard.down('ShiftLeft'); await sleep(650);
  await A.page.keyboard.up('ShiftLeft'); await A.page.keyboard.up('KeyW'); await sleep(400);
  sa = await state(A);
  const moved = Math.hypot(sa.pos[0] - spawn0[0], sa.pos[2] - spawn0[2]);
  check('running with W + Sprint for over a second moves the player while health stays 100 and both hunger/water drain equally (task63 live rates)',
    moved > 2 && sa.vitals.health === 100 && nearFull(sa.vitals.hunger) && sa.vitals.hunger<100 && nearFull(sa.vitals.water) && sa.vitals.water<100 && Math.abs(sa.vitals.hunger-sa.vitals.water)<.02 &&
    barsMatch(sa.bars,sa.vitals) && sa.vitals.lastDamage === null,
    { moved: Math.round(moved * 100) / 100, vitals: sa.vitals, ratios: sa.bars.map((b) => b.ratio) });
  await shot(A, 'task19_vitals_full.png');

  // ---------- real health damage ----------
  const partial = await ev(A, () => window.__island.damagePlayer(40, 'probe-body'));
  await sleep(350);
  sa = await state(A);
  const hp = sa.bars[0], wp = sa.bars[1], fp = sa.bars[2];
  check('damagePlayer(40) actually reduces health to 60 and reports the applied damage',
    partial.ok === true && partial.applied === 40 && partial.health === 60 && partial.dead === false &&
    sa.vitals.health === 60 && sa.vitals.alive === true && sa.vitals.lastDamage && sa.vitals.lastDamage.amount === 40 && sa.vitals.lastDamage.cause === 'probe-body',
    { result: partial, vitals: sa.vitals });
  check('the health bar alone shrinks to exactly 60% and reflects the hit in both visuals and ARIA',
    Math.abs(hp.ratio - 0.6) < 0.004 && Math.abs(hp.fillWidth - hp.width * 0.6) < 0.6 && hp.now === 60 && hp.dataValue === 60 && hp.text === '60 out of 100' &&
    hp.hit === true && hp.critical === false && nearFull(wp.ratio*100) && nearFull(fp.ratio*100) && nearFull(sa.vitals.water) && nearFull(sa.vitals.hunger) && barsMatch([wp,fp],sa.vitals),
    { health: { ratio: hp.ratio, fillWidth: hp.fillWidth, width: hp.width, now: hp.now, text: hp.text, hit: hp.hit, critical: hp.critical }, water: wp.ratio, hunger: fp.ratio });
  check('a 40-damage hit leaves live hunger/water near full and equal (not damaged) and health remains in effect (above zero)',
    nearFull(sa.vitals.hunger) && nearFull(sa.vitals.water) && Math.abs(sa.vitals.hunger-sa.vitals.water)<.02 && sa.vitals.health === 60 && sa.vitals.dead === false && !sa.death.open,
    { health: sa.vitals.health, hunger: sa.vitals.hunger, water: sa.vitals.water, dead: sa.vitals.dead });
  await shot(A, 'task19_vitals_damaged.png');

  const invalid = await ev(A, () => [
    window.__island.damagePlayer(0, 'zero'), window.__island.damagePlayer(-15, 'negative'),
    window.__island.damagePlayer(NaN, 'nan'), window.__island.damagePlayer('oops', 'text'), window.__island.damagePlayer(Infinity, 'inf'),
  ]);
  sa = await state(A);
  check('invalid or non-positive damage is ignored without changing health or the damage bar; live hunger/water only continue their small normal drain',
    invalid.every((r) => r.ok === false && r.applied === 0 && r.reason === 'invalid') && sa.vitals.health === 60 && nearFull(sa.vitals.hunger) && sa.vitals.hunger<100 && nearFull(sa.vitals.water) && Math.abs(sa.vitals.hunger-sa.vitals.water)<.02 && sa.vitals.lastDamage.amount===40 && Math.abs(sa.bars[0].ratio - 0.6) < 0.004,
    { results: invalid, health: sa.vitals.health, ratio: sa.bars[0].ratio });

  await sleep(250);
  sb = await state(B);
  const remA60 = aliveRemote(sb.remote, 'Alice');
  check('the other player is streamed Alice\'s damaged health and live near-full hunger/water',
    !!remA60 && remA60.health === 60 && nearFull(remA60.hunger) && nearFull(remA60.water) && Math.abs(remA60.hunger-remA60.water)<.03 && remA60.alive === true, sb.remote);

  // ---------- late joiner receives current vitals in the welcome room state ----------
  const C = await mk('Cara');
  await sleep(500);
  let sc = await state(C);
  const remCA60 = aliveRemote(sc.remote, 'Alice');
  check('a late joiner receives Alice\'s current health 60 and live near-full hunger/water from the room snapshot/state stream',
    !!remCA60 && remCA60.ready === true && remCA60.health === 60 && nearFull(remCA60.hunger) && nearFull(remCA60.water) && Math.abs(remCA60.hunger-remCA60.water)<.03 && remCA60.alive === true, sc.remote);

  // ---------- lethal damage, death screen, frozen input, further hits ignored ----------
  sa = await ensureControl(A);
  const beforeLethal = sa.pos.slice();
  const lethal = await ev(A, () => window.__island.damagePlayer(999, 'probe-lethal'));
  await sleep(600);
  sa = await state(A);
  check('a lethal hit applies only the remaining 60 damage, clamps health to 0 and marks the player dead',
    lethal.ok === true && lethal.applied === 60 && lethal.health === 0 && lethal.dead === true &&
    sa.vitals.health === 0 && sa.vitals.alive === false && sa.vitals.dead === true && sa.vitals.deathCause === 'probe-lethal',
    { result: lethal, vitals: sa.vitals });
  check('the health bar is empty and reads 0 while live hunger and water remain near full and equal',
    sa.bars[0].ratio <= 0.001 && sa.bars[0].now === 0 && sa.bars[0].dataValue === 0 && sa.bars[0].text === '0 out of 100' && sa.bars[0].critical === false &&
    nearFull(sa.vitals.water) && nearFull(sa.vitals.hunger) && Math.abs(sa.vitals.hunger-sa.vitals.water)<.02 && barsMatch([sa.bars[1],sa.bars[2]],sa.vitals),
    sa.bars.map((b) => ({ key: b.key, ratio: b.ratio, now: b.now, text: b.text, critical: b.critical })));
  check('death opens the YOU DIED / RESPAWN dialog with the button focused and a readable message',
    sa.death.exists && sa.death.open && sa.death.ariaHidden === 'false' && sa.death.visibility === 'visible' &&
    sa.death.opacity >= 0.95 && sa.death.pointerEvents === 'auto' && sa.death.focused && sa.death.title === 'YOU DIED' && sa.death.message.length > 5,
    sa.death);
  check('death releases pointer lock to a visible cursor without opening options, inventory or the start overlay',
    !sa.locked && !sa.soft && sa.cursor !== 'none' && sa.crosshair === 'none' && sa.overlay === 'none' &&
    !sa.optionsOpen && !sa.invOpen && sa.keysDown.length === 0,
    { locked: sa.locked, soft: sa.soft, cursor: sa.cursor, crosshair: sa.crosshair, overlay: sa.overlay, options: sa.optionsOpen, inventory: sa.invOpen, keys: sa.keysDown });

  await A.page.keyboard.down('KeyW'); await sleep(500);
  const midDead = await state(A);
  await A.page.keyboard.up('KeyW'); await sleep(250);
  sa = await state(A);
  const drift = Math.hypot(sa.pos[0] - beforeLethal[0], sa.pos[1] - beforeLethal[1], sa.pos[2] - beforeLethal[2]);
  check('the dead player is frozen: holding W records no movement key and the camera position does not change',
    drift < 0.0001 && midDead.keysDown.length === 0 && sa.keysDown.length === 0 && sa.vitals.health === 0 && sa.death.open,
    { drift, midKeys: midDead.keysDown, keys: sa.keysDown, before: beforeLethal, after: sa.pos });

  const extra = await ev(A, () => window.__island.damagePlayer(25, 'probe-after-death'));
  await sleep(200);
  sa = await state(A);
  check('damage arriving after death is ignored and cannot change zero health or the near-full hunger/water that froze with death',
    extra.ok === false && extra.applied === 0 && extra.reason === 'dead' && sa.vitals.health === 0 && nearFull(sa.vitals.hunger) && nearFull(sa.vitals.water) && Math.abs(sa.vitals.hunger-sa.vitals.water)<.02 && sa.death.open,
    { result: extra, vitals: sa.vitals });

  await shot(A, 'task19_vitals_dead.png');
  await sleep(250);
  sb = await state(B); sc = await state(C);
  const remDeadB = aliveRemote(sb.remote, 'Alice'), remDeadC = aliveRemote(sc.remote, 'Alice');
  check('other players and the earlier late joiner see Alice die in real time (health 0, alive false)',
    !!remDeadB && remDeadB.health === 0 && remDeadB.alive === false && nearFull(remDeadB.hunger) && nearFull(remDeadB.water) && Math.abs(remDeadB.hunger-remDeadB.water)<.03 &&
    !!remDeadC && remDeadC.health === 0 && remDeadC.alive === false && nearFull(remDeadC.hunger) && nearFull(remDeadC.water) && Math.abs(remDeadC.hunger-remDeadC.water)<.03,
    { bob: sb.remote, cara: sc.remote });

  // ---------- real RESPAWN button click ----------
  await front(A);
  await puppeteer.clickSelector(A.page, '#respawn-btn');
  await sleep(900);
  sa = await state(A);
  const respawnDist = Math.hypot(sa.pos[0] - spawn0[0], sa.pos[1] - spawn0[1], sa.pos[2] - spawn0[2]);
  check('clicking RESPAWN restores health and resets hunger/water near fresh 100 (then live drain resumes), clearing damage/death state',
    sa.vitals.health === 100 && nearFull(sa.vitals.hunger) && nearFull(sa.vitals.water) && Math.abs(sa.vitals.hunger-sa.vitals.water)<.02 && sa.vitals.alive === true && sa.vitals.dead === false &&
    sa.vitals.lastDamage === null && sa.vitals.deathCause === null &&
    barsMatch(sa.bars,sa.vitals) && sa.bars.every((b) => b.now === 100 && b.dataValue === 100 && b.text === '100 out of 100' && !b.critical),
    { vitals: sa.vitals, bars: sa.bars.map((b) => ({ key: b.key, ratio: b.ratio, now: b.now, text: b.text })) });
  check('respawn closes the death dialog, places the player back on the ground at spawn and clears the critical/hit state',
    !sa.death.open && sa.death.ariaHidden === 'true' && !sa.death.focused && respawnDist < 0.02 && sa.onGround === true && sa.bars[0].hit === false,
    { death: sa.death, distanceFromSpawn: respawnDist, onGround: sa.onGround, hit: sa.bars[0].hit });
  check('respawn returns directly to hidden-cursor gameplay with the crosshair visible and no dialog open',
    (sa.locked || sa.soft) && sa.crosshair === 'block' && !sa.optionsOpen && !sa.invOpen && sa.overlay === 'none' && sa.keysDown.length === 0 &&
    (!sa.soft || sa.cursor === 'none'),
    { locked: sa.locked, soft: sa.soft, cursor: sa.cursor, crosshair: sa.crosshair, options: sa.optionsOpen, inv: sa.invOpen, overlay: sa.overlay, keys: sa.keysDown });

  await sleep(300);
  sb = await state(B); sc = await state(C);
  const remBackB = aliveRemote(sb.remote, 'Alice'), remBackC = aliveRemote(sc.remote, 'Alice');
  check('Bob and Cara receive the respawned Alice at full health, alive, with freshly reset near-full live hunger/water',
    !!remBackB && remBackB.health === 100 && remBackB.alive === true && nearFull(remBackB.hunger) && nearFull(remBackB.water) && Math.abs(remBackB.hunger-remBackB.water)<.03 &&
    !!remBackC && remBackC.health === 100 && remBackC.alive === true && nearFull(remBackC.hunger) && nearFull(remBackC.water) && Math.abs(remBackC.hunger-remBackC.water)<.03,
    { bob: sb.remote, cara: sc.remote });

  // A second non-lethal hit after respawn confirms the health path works again and low-health state is live.
  const low = await ev(A, () => window.__island.damagePlayer(85, 'probe-low'));
  await sleep(350);
  sa = await state(A);
  check('after respawn health can be damaged again; 15 health shows a 15% bar and the live critical class',
    low.ok === true && low.health === 15 && low.dead === false && sa.vitals.health === 15 && sa.vitals.alive === true &&
    Math.abs(sa.bars[0].ratio - 0.15) < 0.004 && sa.bars[0].critical === true && nearFull(sa.vitals.water) && nearFull(sa.vitals.hunger) && barsMatch([sa.bars[1],sa.bars[2]],sa.vitals),
    { result: low, vitals: sa.vitals, healthRatio: sa.bars[0].ratio, critical: sa.bars[0].critical, waterRatio: sa.bars[1].ratio, hungerRatio: sa.bars[2].ratio });

  // ---------- clean end state ----------
  await ev(A, () => { window.__island.damagePlayer(999, 'probe-cleanup'); return window.__island.respawnPlayer(); });
  await sleep(500);
  sa = await state(A); sb = await state(B); sc = await state(C);
  check('the debug respawn entry point also recovers the player for a clean handoff',
    sa.vitals.health === 100 && nearFull(sa.vitals.hunger) && nearFull(sa.vitals.water) && sa.vitals.alive === true && !sa.death.open &&
    barsMatch(sa.bars,sa.vitals) && sa.bars.every((b) => b.now === 100),
    { vitals: sa.vitals, ratios: sa.bars.map((b) => b.ratio), death: sa.death.open });
  check('no movement keys remain latched on any client', [sa, sb, sc].every((s) => s.keysDown.length === 0),
    { a: sa.keysDown, b: sb.keysDown, c: sc.keysDown });
  check('no console or page errors on any of the three browser clients', allErrs.every((e) => e.length === 0), allErrs.map((e) => e.slice(0, 3)));

  const failures = checks.filter((c) => !c.ok).length;
  console.log((failures === 0 ? 'ALL PASS ' : failures + ' FAILURES ') + (checks.length - failures) + '/' + checks.length);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
