// Verifies Task 8: the radial piece picker matches the reference screenshot's
// style and design language — cream ring, red line-art icons, red sector with
// white icon on the highlighted wedge, dark hub showing the piece name +
// description — while keeping the probe contract intact (10 .wedge children
// of #radial, textContent = piece name, centres 140 px out, click-through
// ring/hub).
const puppeteer = require('./virtual_input');
const { grantLegacyKit } = require('./probe_kit');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = (process.env.BASE_URL || 'http://localhost:8021') + '/index.html';
const OUT = 'C:\\Users\\Osman\\Documents\\deepseek-harness\\default-workspace\\qwen4-local\\test_qwen_proj\\dbg';

let failures = 0;
function check(name, cond) {
  console.log((cond ? 'PASS' : 'FAIL') + '  ' + name);
  if (!cond) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 30000 });
  await sleep(300);
  // Base-game handoff: restore the historical 20-stack starter kit (build plan
  // on hotbar 2) as an explicit fixture for the build radial probe.
  await grantLegacyKit(page);

  // ---- A. load-time DOM contract ----------------------------------------
  let s = await page.evaluate(() => {
    const radial = document.getElementById('radial');
    const fx = document.getElementById('radialfx');
    const wedges = [...radial.children];
    return {
      errorBanner: !!document.getElementById('error-banner'),
      childCount: wedges.length,
      names: wedges.map((w) => w.textContent),
      idx: wedges.map((w) => +w.dataset.idx),
      hasSvg: wedges.every((w) => !!w.querySelector('svg')),
      hiddenLabels: wedges.every((w) => {
        const l = w.querySelector('.lbl');
        return l && getComputedStyle(l).position === 'absolute';
      }),
      fxExists: !!fx,
      fxHidden: fx ? getComputedStyle(fx).display === 'none' : false,
      radialHidden: getComputedStyle(radial).display === 'none',
    };
  });
  check('no error banner at load', !s.errorBanner);
  check('#radial holds exactly the 10 wedges', s.childCount === 10 && s.idx.join() === '0,1,2,3,4,5,6,7,8,9');
  check('wedge textContent keeps the piece names',
    s.names[0] === 'Square Foundation' && s.names[8] === 'L Stairs' && s.names[9] === 'U Stairs');
  check('every wedge carries a line-art svg icon', s.hasSvg);
  check('piece names live in hidden labels', s.hiddenLabels);
  check('ring/hub layer exists and is hidden at load', s.fxExists && s.fxHidden && s.radialHidden);

  // ---- B. open the radial ------------------------------------------------
  // Entering build mode goes through the hotbar plan; setPiece alone does
  // not switch BUILD.mode, and openRadial refuses outside build mode.
  await page.evaluate(() => window.__island.inventory.selectHotbar(1));
  await sleep(120);
  await page.evaluate(() => window.__island.build.openRadial());
  await sleep(120);

  s = await page.evaluate(() => {
    const fx = document.getElementById('radialfx');
    const ring = fx.querySelector('.ring');
    const hub = fx.querySelector('.hub');
    const rs = getComputedStyle(ring);
    const hs = getComputedStyle(hub);
    const wedge = document.querySelector('#radial .wedge');
    const ws = getComputedStyle(wedge);
    const icon = wedge.querySelector('svg');
    return {
      fxShown: getComputedStyle(fx).display !== 'none',
      radialShown: getComputedStyle(document.getElementById('radial')).display === 'flex',
      ringBg: rs.backgroundImage,
      ringRadius: rs.borderRadius,
      hubBg: hs.backgroundColor,
      hubRadius: hs.borderRadius,
      iconStroke: icon.getAttribute('stroke'),
      iconColor: getComputedStyle(icon).color,
      wedgePointer: ws.pointerEvents,
      hubPointer: hs.pointerEvents,
      ringPointer: rs.pointerEvents,
    };
  });
  check('opening shows ring + hub + wedges', s.fxShown && s.radialShown);
  check('ring is a cream disc', /radial-gradient/.test(s.ringBg) && /247, 240, 227/.test(s.ringBg) && s.ringRadius === '50%');
  check('hub is a dark translucent circle', /rgba\(20, 27, 35/.test(s.hubBg) && s.hubRadius === '50%');
  check('icons are stroked line art', s.iconStroke === 'currentColor');
  check('ring + hub are click-through', s.ringPointer === 'none' && s.hubPointer === 'none');
  check('wedges stay clickable', s.wedgePointer === 'auto');

  // ---- C. highlight follows the cursor; hub mirrors it ------------------
  const geo = await page.evaluate(() => {
    const r = document.getElementById('radial').getBoundingClientRect();
    const wedges = [...document.getElementById('radial').children].map((w) => {
      const b = w.getBoundingClientRect();
      return { idx: +w.dataset.idx, cx: b.left + b.width / 2, cy: b.top + b.height / 2 };
    });
    return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, wedges };
  });
  const target = geo.wedges[6]; // Triangle Floor
  await page.mouse.move(target.cx, target.cy);
  await sleep(150);

  s = await page.evaluate((idx) => {
    const hi = document.querySelector('#radial .wedge.hi');
    const plate = hi && hi.querySelector('.plate');
    const ps = plate ? getComputedStyle(plate) : null;
    return {
      hi: window.__island.build.radialHi,
      hiIdx: hi ? +hi.dataset.idx : -1,
      plateShown: ps ? ps.display === 'block' : false,
      plateBg: ps ? ps.backgroundImage : '',
      hubName: document.querySelector('#radialfx .hub .nm').textContent,
      hubDesc: document.querySelector('#radialfx .hub .ds').textContent,
      iconColor: hi ? getComputedStyle(hi.querySelector('svg')).color : '',
    };
  }, target.idx);
  check('cursor on a wedge highlights it', s.hi === target.idx && s.hiIdx === target.idx);
  check('highlighted wedge gets the red sector plate', s.plateShown && /226, 87, 75/.test(s.plateBg));
  check('highlighted icon turns white', /255, 255, 255/.test(s.iconColor));
  check('hub shows the highlighted piece name + description',
    s.hubName === 'Triangle Floor' && s.hubDesc.length > 0);

  // ---- D. hit-testing contract (probes rely on this) ---------------------
  s = await page.evaluate((g) => {
    const at = (x, y) => {
      const el = document.elementFromPoint(x, y);
      const w = el && el.closest ? el.closest('.wedge') : null;
      return w ? +w.dataset.idx : -1;
    };
    const centreHits = g.wedges.every((w, k) => at(w.cx, w.cy) === k);
    const hole = at(g.cx, g.cy + 45);
    const radiusOk = g.wedges.every((w) => {
      const d = Math.hypot(w.cx - g.cx, w.cy - g.cy);
      return Math.abs(d - 140) < 2.5;
    });
    return { centreHits, hole, radiusOk };
  }, geo);
  check('wedge centres resolve to their own wedge', s.centreHits);
  check('ring hole is open canvas, not a wedge', s.hole === -1);
  check('wedges sit 140 px from the centre', s.radiusOk);

  // Screenshot with the radial up (cursor on wedge 6). Wait past the
  // build-mode toast so it does not sit in the shot.
  await sleep(1900);
  await page.screenshot({ path: OUT + '\\task8_radial.png' });

  // ---- E. close hides everything again -----------------------------------
  await page.evaluate(() => window.__island.build.closeRadial(false));
  await sleep(120);
  s = await page.evaluate(() => ({
    fxHidden: getComputedStyle(document.getElementById('radialfx')).display === 'none',
    radialHidden: getComputedStyle(document.getElementById('radial')).display === 'none',
  }));
  check('closing hides ring + hub + wedges', s.fxHidden && s.radialHidden);

  check('no page errors', errors.length === 0);
  if (errors.length) console.log(errors.join('\n'));
  console.log(failures === 0 ? '\nALL PASS' : '\nFAILURES: ' + failures);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})();
