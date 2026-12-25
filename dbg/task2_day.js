// Task 2 probe: day/night cycle is 60 min = 45 min daytime + 15 min nighttime.
// The sky landmarks stay 0 sunrise / 0.25 noon / 0.5 sunset / 0.75 midnight, so
// the shared clock (shared/day-cycle.js) advances at 1/5400 per second through
// the light half [0, 0.5) and 1/1800 per second through the dark half [0.5, 1).
// Run: BASE_URL=http://localhost:8021 node dbg/task2_day.js
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const URL = BASE + '/index.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 900, height: 620 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.terrain', { timeout: 60000 });
  // Wait for the multiplayer welcome clock sync: setDayTime() before the socket
  // is online would be overwritten by the server's clock on welcome.
  await page.waitForFunction('window.__island.multiplayer && window.__island.multiplayer.online === true', { timeout: 20000 });
  await sleep(500);

  const r = await page.evaluate(async () => {
    const isl = window.__island;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const res = {};
    const DC = window.DustDayCycle;

    res.dayLength = isl.dayLength;
    res.cycle = DC ? {
      length: DC.DAY_LENGTH, dayFraction: DC.DAY_FRACTION, nightFraction: DC.NIGHT_FRACTION,
      daySeconds: DC.DAYTIME_SECONDS, nightSeconds: DC.NIGHTTIME_SECONDS,
      dayRate: DC.DAY_RATE, nightRate: DC.NIGHT_RATE,
      noon: DC.NOON, midnight: DC.MIDNIGHT,
    } : null;

    // Measure the client sky clock rate over real wall-clock time in the light
    // half (start 0.30): expected 1/5400 per second. The 600 ms settle lets the
    // clock:set round-trip and any in-flight 1 Hz server clock broadcast land
    // before the window starts (both clocks then run at the same rate).
    isl.setDayTime(0.30);
    await sleep(600);
    const d0 = isl.timeOfDay, dw0 = performance.now();
    await sleep(3000);
    res.dayRate = (isl.timeOfDay - d0) / ((performance.now() - dw0) / 1000);

    // ... and in the dark half (start 0.60): expected 1/1800 per second.
    isl.setDayTime(0.60);
    await sleep(600);
    const n0 = isl.timeOfDay, nw0 = performance.now();
    await sleep(2200);
    res.nightRate = (isl.timeOfDay - n0) / ((performance.now() - nw0) / 1000);

    // The mapping must survive: noon sky bright, midnight sky dark.
    const lum = () => {
      const c = isl.scene.background;
      return c ? 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b : -1;
    };
    isl.setDayTime(0.25); await sleep(350);
    const noon = lum();
    res.daytimeAtNoon = DC ? DC.isDaytime(isl.timeOfDay) : null;
    isl.setDayTime(0.75); await sleep(350);
    const midnight = lum();
    res.daytimeAtMidnight = DC ? DC.isDaytime(isl.timeOfDay) : null;
    res.noonLum = +noon.toFixed(3);
    res.midnightLum = +midnight.toFixed(3);
    isl.setDayTime(0.30); // restore morning light
    return res;
  });

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));

  const checks = [
    ['full cycle length is 3600 s (60 min: 45 min day + 15 min night)', r.dayLength === 3600 && r.cycle && r.cycle.length === 3600 && r.cycle.dayFraction === 0.75 && r.cycle.nightFraction === 0.25 && r.cycle.daySeconds === 2700 && r.cycle.nightSeconds === 900],
    ['client daytime clock advances at ~1/5400 per second (45 min light half)', r.dayRate > 0.00015 && r.dayRate < 0.00023],
    ['client nighttime clock advances at ~1/1800 per second (15 min dark half)', r.nightRate > 0.00045 && r.nightRate < 0.00068],
    ['landmarks unchanged: noon is daytime with a bright sky, midnight is night with a dark sky', r.daytimeAtNoon === true && r.daytimeAtMidnight === false && r.noonLum > 0.3 && r.midnightLum < 0.15],
    ['no page errors', errs.length === 0],
  ];
  let pass = true;
  for (const [name, ok] of checks) {
    console.log((ok ? 'PASS' : 'FAIL') + '  ' + name);
    if (!ok) pass = false;
  }
  console.log(pass ? 'ALL PASS' : 'FAIL');
  await browser.close();
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
