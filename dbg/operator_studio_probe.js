// Animation Lab editor-flow probe. Complements pose_tuner_keyframes_probe.js:
// this focuses on authoring a custom key between the built-in swing keys,
// playing/pausing the real preview, saving it, and deleting/resetting the edit.
const fs = require('fs');
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const OUT = path.join(__dirname, 'operator_pose_tuner_shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1400) : '')); };
  const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 600000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
  const page = await browser.newPage(); await page.setViewport({ width: 1500, height: 940, deviceScaleFactor: 1 });
  const errors = [];
  page.on('pageerror', (e) => { errors.push(e.message); console.log('PAGEERROR', e.message); });
  page.on('console', (m) => { if (m.type() === 'error' && !/favicon|404/.test(m.text())) { errors.push(m.text()); console.log('CONSOLE', m.text()); } });
  async function load() { await page.goto(BASE + '/pose-tuner.html', { waitUntil: 'domcontentloaded', timeout: 180000 }); await page.waitForFunction('window.__poseTunerReady === true', { timeout: 180000 }); await sleep(550); }
  const select = async (id, value) => { await page.evaluate(({ id, value }) => { const el = document.getElementById(id); el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); }, { id, value }); await sleep(650); };
  const setTime = async (value) => { await page.evaluate((value) => { const el = document.getElementById('anim-time'); el.value = String(value); el.dispatchEvent(new Event('input', { bubbles: true })); }, value); await sleep(550); };
  const setSlider = async (key, axis, value) => { await page.evaluate(({ key, axis, value }) => { const el = document.querySelector(`input[data-vec="${key}"][data-axis="${axis}"]`); el.value = String(value); el.dispatchEvent(new Event('input', { bubbles: true })); }, { key, axis, value }); await sleep(500); };
  const chips = () => page.evaluate(() => [...document.querySelectorAll('.key-chip')].map((c) => ({ text: c.textContent.replace(/\s+/g, ' ').trim(), index: Number(c.dataset.keyIndex), t: Number(c.dataset.keyT), stock: c.classList.contains('stock'), edited: c.classList.contains('edited'), active: c.classList.contains('active') })));
  const readVm = () => page.evaluate(() => { const w = window.poseTuner.win; return { p: JSON.parse(w.eval('JSON.stringify(vmGroup.position.toArray())')), r: JSON.parse(w.eval('JSON.stringify(vmGroup.rotation.toArray().slice(0, 3))')), s: JSON.parse(w.eval('JSON.stringify(vmGroup.scale.toArray())')) }; });
  const close = (a, b, eps = 0.002) => Math.abs(a - b) <= eps;

  await load();
  await select('item-select', 'axe'); await select('anim-clip-select', 'swing_tool');
  let cs = await chips();
  check('Axe swing shows five built-in keys before any edit', cs.length === 5 && cs.every((c) => c.stock && c.index === -1) && cs.map((c) => c.text.replace(/^◆\s*/, '').replace(/\s+[0-9.]+%$/, '')).join('|') === 'Rest|Windup|Hit|Follow-through|Rest', cs);

  await setTime(0.35);
  const base = await page.evaluate(() => window.poseTuner.tuner.animStockPose('axe', 'swing_tool', 0.35));
  const before = await readVm();
  check('At 35% between built-in keys the preview is the original authored non-linear axe pose', close(before.p[0], base.p[0], 0.001) && close(before.r[1], base.r[1], 0.001) && close(before.s[0], base.s[0], 0.001), { before, base });

  await page.evaluate(() => document.getElementById('anim-add-key').click()); await sleep(650);
  cs = await chips();
  let raw = await page.evaluate(() => window.poseTuner.tuner.animList('axe').swing_tool || []);
  check('Adding a custom key at 35% keeps all five stock anchors and adds one Custom key there',
    cs.length === 6 && cs.filter((c) => c.stock).length === 5 && cs.filter((c) => !c.stock).length === 1 && cs.find((c) => !c.stock).t === 0.35 &&
    cs.find((c) => !c.stock).active && raw.length === 6 && close(raw[2].t, 0.35, 1e-6), { chips: cs });
  check('The new custom key starts at the full rest/default pose with zero change to the axe preview',
    close((await readVm()).p[0], before.p[0], 0.001) && close((await readVm()).s[0], base.s[0], 0.001), { before: before.p, after: (await readVm()).p });

  await setSlider('key-p', 0, base.p[0] + 0.06);
  const edited = await readVm();
  raw = await page.evaluate(() => window.poseTuner.tuner.animList('axe').swing_tool || []);
  check('Editing the custom key moves the real axe by +0.06 m at its time while keeping other stock anchors at zero',
    close(edited.p[0], base.p[0] + 0.06, 0.001) && close(raw[2].pose.viewOffset.p[0], 0.06, 0.001) &&
    raw.filter((k, i) => i !== 2).every((k) => Object.values(k.pose.viewOffset).every((a) => a.every((n) => n === 0))), { vm: edited, base: base.p, customOffset: raw[2].pose.viewOffset });
  await page.screenshot({ path: path.join(OUT, '03_item_keyframes_interpolated.png'), type: 'png' });

  await page.evaluate(() => document.getElementById('anim-play').click()); await sleep(700);
  const playing = await page.evaluate(() => ({ playing: window.poseTuner.state.playing, time: window.poseTuner.state.time, label: document.getElementById('anim-play').textContent, vm: window.__island ? null : window.poseTuner.win.__island.operator.viewmodel.state }));
  check('Play advances the clip clock and flips to Pause while the real item preview follows', playing.playing === true && Math.abs(playing.time - 0.35) > 0.015 && /Pause/.test(playing.label) && playing.vm && playing.vm.action === 'swing_tool', playing);
  await page.screenshot({ path: path.join(OUT, '04_playback_running.png'), type: 'png' });
  await page.evaluate(() => document.getElementById('anim-play').click()); await sleep(150);
  const paused = await page.evaluate(() => ({ playing: window.poseTuner.state.playing, time: window.poseTuner.state.time, label: document.getElementById('anim-play').textContent }));
  await sleep(350);
  const paused2 = await page.evaluate(() => ({ playing: window.poseTuner.state.playing, time: window.poseTuner.state.time }));
  check('Pause stops the playback loop and holds the clip time', paused.playing === false && paused2.playing === false && close(paused.time, paused2.time, 0.001) && !/Pause/.test(paused.label), { paused, paused2 });

  await page.evaluate(() => document.getElementById('save-local').click()); await sleep(300);
  await load();
  await select('item-select', 'axe'); await select('anim-clip-select', 'swing_tool');
  cs = await chips(); raw = await page.evaluate(() => window.poseTuner.tuner.animList('axe').swing_tool || []);
  check('Saved custom key persists alongside the five stock anchors and is marked Custom after reload',
    cs.length === 6 && raw.length === 6 && close(raw[2].pose.viewOffset.p[0], 0.06, 0.001) && cs.find((c) => !c.stock).index >= 0 && cs.filter((c) => c.stock).every((c) => !c.edited), { chips: cs });
  await page.evaluate(() => document.querySelector('.key-chip:not(.stock)').click()); await sleep(650);
  let st = await page.evaluate(() => ({ keyIndex: window.poseTuner.state.keyIndex, time: window.poseTuner.state.time, keyPose: window.poseTuner.current.keyPose, keyMode: !!window.poseTuner.current.__keyMode }));
  check('Clicking the persisted Custom chip selects that exact key at 35% and shows its edited pose', st.keyMode && close(st.time, 0.35, 1e-6) && close(st.keyPose.p[0], base.p[0] + 0.06, 0.002), st);

  await page.evaluate(() => document.getElementById('anim-del-key').click()); await sleep(650);
  cs = await chips(); raw = await page.evaluate(() => window.poseTuner.tuner.animList('axe').swing_tool || []);
  check('Delete selected key removes only the custom 35% key, leaving the built-in swing and zero anchors intact',
    cs.length === 5 && cs.every((c) => c.stock && !c.edited) && raw.length === 5 && cs.every((c) => c.index >= 0) && cs.every((c) => !/Custom/.test(c.text)), { chips: cs });
  await page.evaluate(() => document.getElementById('anim-clear-clip').click()); await sleep(650);
  cs = await chips(); raw = await page.evaluate(() => window.poseTuner.tuner.animList('axe').swing_tool || []);
  check('Reset clip to stock removes all zero anchors too, restoring the clean five-key stock timeline',
    cs.length === 5 && cs.every((c) => c.stock && !c.edited && c.index === -1) && raw.length === 0, { chips: cs });

  check('no page errors during the editor-flow checks', errors.length === 0, errors.slice(0, 6));
  const failed = checks.filter((c) => !c).length;
  console.log(`RESULT ${checks.length - failed}/${checks.length} passed`);
  fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify({ checks, errors }, null, 1));
  await browser.close(); process.exit(failed ? 1 : 0);
})();
