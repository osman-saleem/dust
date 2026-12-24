// Task 9 probe: the running game and launcher identify the project as "Dust",
// not the old "Island Walk" name.
// Run: SHOT=1 node dbg/task9_rename_dust.js   (expects http://localhost:8021 serving)
const fs = require('fs');
const path = require('path');
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = (process.env.BASE_URL || 'http://localhost:8021') + '/index.html';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.build', { timeout: 60000 });
  await sleep(350);
  const r = await page.evaluate(() => {
    const overlay = document.getElementById('overlay'), h1 = overlay.querySelector('h1');
    const cs = getComputedStyle(overlay), hs = getComputedStyle(h1);
    return {
      title: document.title,
      h1: h1.textContent,
      overlayDisplay: cs.display,
      headingVisible: hs.display !== 'none' && hs.visibility !== 'hidden' && h1.getBoundingClientRect().width > 0,
      headingFont: hs.fontSize,
      headingRect: (() => { const b = h1.getBoundingClientRect(); return [b.left, b.top, b.width, b.height].map((v) => +v.toFixed(1)); })(),
      paragraph: overlay.querySelector('p').textContent,
      includesOld: /island\s*walk/i.test(document.documentElement.innerHTML),
      runtime: { ready: !!window.__island, vm: window.__island.vm },
    };
  });
  if (process.env.SHOT) {
    await sleep(1500); // let the startup item toast fade so the title is clear
    await page.screenshot({ path: path.join(__dirname, 'task9_dust_title.png') });
  }
  const root = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const bat = fs.readFileSync(path.join(root, 'start-server.bat'), 'utf8');
  const files = { indexTitleDust: /<title>Dust<\/title>/.test(html), indexHeadingDust: /<h1>DUST<\/h1>/.test(html), indexOld: /island\s*walk/i.test(html), batDust: /Dust server/.test(bat) && /rem Dust -/.test(bat), batOld: /island\s*walk/i.test(bat) };
  console.log(JSON.stringify({ runtime: r, files, errs }, null, 2));
  const checks = [
    ['browser tab title is exactly "Dust"', r.title === 'Dust'],
    ['start overlay heading reads DUST (visible, original 2.2rem styling)', r.h1 === 'DUST' && r.overlayDisplay === 'flex' && r.headingVisible && r.headingFont === '35.2px'],
    ['old "Island Walk" name is gone from the rendered document', r.includesOld === false && !/island\s*walk/i.test(r.paragraph)],
    ['index source uses Dust in title and overlay heading and contains no old name', files.indexTitleDust && files.indexHeadingDust && !files.indexOld],
    ['launcher comments/window/error messages use Dust and contain no old name', files.batDust && !files.batOld],
    ['game still boots normally after rename', r.runtime.ready && r.runtime.vm === 'rock'],
    ['no page errors', errs.length === 0],
  ];
  let failures = 0;
  for (const [name, ok] of checks) { console.log((ok ? 'PASS' : 'FAIL') + '  ' + name); if (!ok) failures++; }
  console.log((failures === 0 ? 'ALL PASS' : failures + ' FAILURES') + ' (' + (checks.length - failures) + '/' + checks.length + ')');
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
