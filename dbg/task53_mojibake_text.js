// Task 53 regression: no double-encoded UTF-8 (Windows-1252 mojibake) remains
// in any served game source, and the real OPTIONS readout / build HUD render
// the intended degree, checkmark, cross and middle-dot glyphs.
// Run: SHOT=1 node dbg/task53_mojibake_text.js
const path = require('path');
const fs = require('fs');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const ROOT = path.join(__dirname, '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1900) : '')); };

  // ---- Static corpus: every browser/server runtime text file -------------
  // UTF-8 decoded as Windows-1252 and re-saved produces visible lead bytes
  // such as Â, â, Ã, ð and C1 controls. None may remain in game code/markup.
  const files = [];
  const addTree = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) { if (!['node_modules', '.git'].includes(e.name)) addTree(p); } else if (/\.(?:js|html)$/.test(e.name)) files.push(p); } };
  for (const e of fs.readdirSync(ROOT, { withFileTypes: true })) if (e.isFile() && /\.(?:js|html)$/.test(e.name)) files.push(path.join(ROOT, e.name));
  addTree(path.join(ROOT, 'client')); addTree(path.join(ROOT, 'server'));
  const badRe = /[ÂâÃð�]|[\u0080-\u009f]/g;
  const hits = [];
  for (const file of files) {
    const s = fs.readFileSync(file, 'utf8');
    for (const m of s.matchAll(badRe)) {
      const before = s.slice(0, m.index); const line = before.split('\n').length; const start = before.lastIndexOf('\n') + 1; const end = s.indexOf('\n', m.index); const text = s.slice(start, end < 0 ? undefined : end).trim();
      hits.push({ file: path.relative(ROOT, file).replace(/\\/g, '/'), line, text: text.slice(0, 180) });
    }
  }
  const relevantHits = hits.filter((h) => ['client/stages/08-inventory-vitals-ui.js', 'client/stages/12-building-aim-ui.js', 'client/stages/15-drops-thrown-bow.js'].some((f) => h.file === f));
  check('all served JavaScript/HTML runtime sources are free of UTF-8-as-Windows-1252 mojibake lead characters and replacement glyphs', hits.length === 0 && files.length > 35, { files: files.length, hits: hits.slice(0, 8), totalHits: hits.length });

  // ---- Live browser: visible UI text after real navigation ---------------
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 }); const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  const ev = (fn, ...args) => page.evaluate(fn, ...args);
  const shot = async (file) => { if (process.env.SHOT) await page.screenshot({ path: path.join(__dirname, file) }); };
  await page.goto(`${BASE}/index.html?room=mojibake_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.multiplayer.online === true', { timeout: 60000 }); await sleep(800);
  await page.mouse.click(640, 360); await sleep(600);

  // Enter real building mode with hotbar key 2. The build bar contains the
  // selected piece description + validity glyph + hint separators.
  await page.keyboard.press('Digit2'); await sleep(400);
  const build = await ev(() => { const el = document.getElementById('buildbar'); const html = el.innerHTML, text = el.innerText; return { mode: __island.build.mode, piece: __island.build.piece, display: getComputedStyle(el).display, html, text, codes: [...new Set([...text].filter((c) => c.codePointAt(0) > 127).map((c) => 'U+' + c.codePointAt(0).toString(16).toUpperCase()))] }; });
  const buildClean = !/[ÂâÃð�]|[\u0080-\u009f]/.test(build.text) && !build.text.includes('�');
  check('real building mode renders a clean selected-piece description: Square Foundation ✓ valid plus the “· R rotate stairs · LMB place · X remove · Esc exit” hint, with no mojibake', build.mode === 'build' && build.display === 'block' && buildClean && build.text.includes('Square Foundation ✓ valid') && build.text.includes('· R rotate stairs · LMB place · X remove · Esc exit') && build.text.includes('hold RMB: pieces (release to pick)'), build);
  await shot('task53_buildbar.png');
  // Every piece description comes through the same clean builder.
  const reasons = await ev(() => { const out = []; const old = BUILD.piece; for (const p of BUILD_PIECES) { BUILD.piece = p.id; updateBuildBar({ ok: false, reason: 'blocked by wall' }); out.push(document.getElementById('buildbar').innerText); } BUILD.piece = old; updateBuildBar({ ok: true }); return out; });
  check('every building-piece description renders a real cross mark ✗ U+2717 and clean middle-dot separators (no âœ / Â· glitches across all catalog pieces)', reasons.length >= 8 && reasons.every((t) => t.includes('✗ blocked by wall') && t.includes(' · R rotate stairs · ') && !/[ÂâÃð�]|[\u0080-\u009f]/.test(t)), reasons.slice(0, 3));

  // Return to the axe, open the real Escape menu and read the live FOV value.
  await page.keyboard.press('Digit1'); await sleep(250); await page.keyboard.press('Escape'); await sleep(300);
  const fov = await ev(() => { const o = document.getElementById('fov-slider'), v = document.getElementById('fov-value'); return { open: __island.optionsOpen, active: document.activeElement.id, fov: __island.camera.fov, slider: o.value, output: v.textContent, codes: [...v.textContent].map((c) => c.codePointAt(0)), text: document.getElementById('options').innerText }; });
  check('Escape OPTIONS shows the live FOV readout as exactly “72°” (ASCII digits followed by U+00B0, not the double-encoded “72Â°”)', fov.open && fov.active === 'fov-slider' && fov.fov === 72 && fov.slider === '72' && fov.output === '72°' && fov.codes.join(',') === '55,50,176', fov);
  await shot('task53_options_fov.png');
  const fovChanged = await ev(() => { const o = document.getElementById('fov-slider'); o.value = '85'; o.dispatchEvent(new Event('input', { bubbles: true })); const v = document.getElementById('fov-value'); return { output: v.textContent, codes: [...v.textContent].map((c) => c.codePointAt(0)), fov: __island.camera.fov, optionsText: document.getElementById('options').innerText }; });
  check('changing FOV to 85 updates the readout live to exactly “85°” with the intended U+00B0 degree sign; all visible OPTIONS text is clean', fovChanged.output === '85°' && fovChanged.codes.join(',') === '56,53,176' && fovChanged.fov === 85 && !/[ÂâÃð�]|[\u0080-\u009f]/.test(fovChanged.optionsText), fovChanged);

  // Pickup count glyph: exercise the actual pickup prompt formatter with a
  // multi-item target. × is U+00D7 multiplication sign, not mojibake "Ã—".
  await page.keyboard.press('Escape'); await sleep(200);
  const prompt = await ev(() => {
    const dir = camera.getWorldDirection(new THREE.Vector3());
    const mesh = { position: pos.clone().add(new THREE.Vector3(0, EYE_HEIGHT, 0)).addScaledVector(dir, 1.5), userData: {} };
    const rec = { id: 'wood', count: 3, mesh, sleeping: true, vel: new THREE.Vector3(), remote: true };
    dropped.push(rec); updatePickupUI();
    const el = document.getElementById('pickup'); const out = { text: el.innerText, html: el.innerHTML, display: getComputedStyle(el).display, codes: [...el.innerText].filter((c) => c.codePointAt(0) > 127).map((c) => 'U+' + c.codePointAt(0).toString(16).toUpperCase()) };
    const ix = dropped.indexOf(rec); if (ix >= 0) dropped.splice(ix, 1); target = null; el.style.display = 'none';
    return out;
  });
  check('the pickup stack prompt uses a single multiplication sign: “Press E to pick up Wood ×3” (U+00D7), with no double-encoded “Ã—” prefix', prompt.display === 'block' && prompt.text === 'Press E to pick up Wood ×3' && prompt.codes.join(',') === 'U+D7' && !prompt.text.includes('Ã'), prompt);
  await ev(() => { target = null; document.getElementById('pickup').style.display = 'none'; });

  check('no console or page errors while rendering repaired building, options and pickup text', errs.length === 0, errs.slice(0, 4));

  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length);
  if (process.env.MOJIBAKE_EXPECT_REGRESSION) console.log('KNOWN BEFORE-FIX HITS ' + relevantHits.length + ': ' + JSON.stringify(relevantHits));
  process.exitCode = passed === checks.length ? 0 : 1; await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
