// Regression: the polished high-quality metal ore must stop reflecting its
// daylight studio environment/self-fill at midnight and read as dark as the
// ordinary boulders around it. Real headless Edge + frozen-frame pixel readback.
// Run with fresh project server: SHOT=1 node dbg/task67_hq_night.js
'use strict';
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 2200) : '')); };
  let browser; const errs = [];
  try {
    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    await page.goto(`${BASE}/index.html?room=hqnight_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.multiplayer.online === true', { timeout: 120000 });
    await page.mouse.click(640, 360); await sleep(550);
    await page.evaluate(() => { document.getElementById('overlay').style.display = 'none'; });

    async function measure(kind, tod, shot) {
      await page.evaluate(async ({ kind, tod }) => {
        const I = __island; I.setDayTime(tod); await new Promise((r) => setTimeout(r, 220));
        const nodes = I.resourceNodes.filter((n) => n.kind === kind && n.alive);
        const n = kind === 'high_quality_metal' ? nodes[0] : nodes[0];
        I.warp(n.x + 2.65, n.z + 0.15); await new Promise((r) => setTimeout(r, 180));
        const eye = I.camera.position;
        I.setYaw(Math.atan2(-(n.x - eye.x), -(n.z - eye.z)));
        I.setPitch(Math.atan2(n.mesh.position.y + 0.02 - eye.y, Math.hypot(n.x - eye.x, n.z - eye.z)));
        window.__measureNode = n; await new Promise((r) => setTimeout(r, 500));
      }, { kind, tod });
      if (shot && process.env.SHOT) await page.screenshot({ path: path.join(__dirname, shot) });
      return await page.evaluate(() => {
        const I = __island, n = window.__measureNode, r = I.renderer, s = I.scene, c = I.camera;
        const gl = r.getContext(), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
        const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        const ctx = cv.getContext('2d', { willReadFrequently: true });
        const grab = () => { ctx.drawImage(r.domElement, 0, 0); return ctx.getImageData(0, 0, w, h).data; };
        // Render the same frame with and without the selected ore. Only pixels
        // changed by that mesh are measured, so terrain/sky/HUD cannot skew it.
        r.render(s, c); const shown = grab();
        const wasVisible = n.mesh.visible; n.mesh.visible = false; r.render(s, c); const hidden = grab(); n.mesh.visible = wasVisible;
        const lum = []; let sx = 0, sy = 0;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const diff = Math.abs(shown[i] - hidden[i]) + Math.abs(shown[i + 1] - hidden[i + 1]) + Math.abs(shown[i + 2] - hidden[i + 2]);
          if (diff < 24) continue;
          lum.push(0.2126 * shown[i] + 0.7152 * shown[i + 1] + 0.0722 * shown[i + 2]); sx += x; sy += y;
        }
        lum.sort((a, b) => a - b);
        const q = (p) => lum[Math.min(lum.length - 1, Math.floor(lum.length * p))];
        const m = n.mesh.material, mats = {};
        for (const kind of Object.keys(I.resourceTypes)) {
          const mm = resourceMats[kind];
          mats[kind] = { color: mm.color.toArray(), roughness: mm.roughness, metalness: mm.metalness, envMapIntensity: mm.envMapIntensity, emissiveIntensity: mm.emissiveIntensity, clearcoat: mm.clearcoat ?? null };
        }
        return {
          kind: n.kind, time: I.timeOfDay, night: I.viewmodelLighting.nightAmount, width: w, height: h,
          count: lum.length, center: [sx / Math.max(1, lum.length), sy / Math.max(1, lum.length)],
          lum: { mean: lum.reduce((a, b) => a + b, 0) / Math.max(1, lum.length), p10: q(.1), p50: q(.5), p90: q(.9) },
          hq: { color: m.color.toArray(), roughness: m.roughness, metalness: m.metalness, clearcoat: m.clearcoat, envMapIntensity: m.envMapIntensity, emissiveIntensity: m.emissiveIntensity, hasEnv: !!m.envMap, map: !!m.map },
          mats,
        };
      });
    }

    const day = await measure('high_quality_metal', 0.25, 'task67_hq_day.png');
    check('during the day the high-quality ore keeps its original polished-metal PBR material (silver/clearcoat/studio reflection/self-fill and marked texture)', day.night === 0 && day.hq.hasEnv && day.hq.map && near(day.hq.envMapIntensity, 2.15) && near(day.hq.emissiveIntensity, 0.34) && near(day.hq.roughness, 0.13) && near(day.hq.metalness, 0.9) && near(day.hq.clearcoat, 1) && day.hq.color.every((v) => near(v, 1)), day.hq);
    check('real daylight rendering still shows a large bright reflective ore', day.count > 10000 && day.lum.mean > 140 && day.lum.p90 > 210, { count: day.count, center: day.center.map((v) => +v.toFixed(1)), lum: day.lum });

    const stoneNight = await measure('stone', 0.75, 'task67_stone_night.png');
    const night = await measure('high_quality_metal', 0.75, 'task67_hq_night.png');
    check('at deep midnight the high-quality ore has zero self-fill, zero studio environment contribution, and a matte low-metal response (only the scene moon/hemisphere lights remain)', night.night === 1 && near(night.hq.envMapIntensity, 0) && near(night.hq.emissiveIntensity, 0) && near(night.hq.roughness, 0.86) && near(night.hq.metalness, 0.04) && near(night.hq.clearcoat, 0) && night.hq.color.every((v) => near(v, 0.30)), { night: night.night, time: night.time, hq: night.hq });
    check('the real midnight frame is dark: high-quality ore luminance falls by at least 80% from its bright daytime rendering and stays in the ordinary night-rock range', night.lum.mean < day.lum.mean * 0.2 && night.lum.mean < 35 && night.lum.p90 < 60 && night.count > 10000, { dayMean: +day.lum.mean.toFixed(2), nightMean: +night.lum.mean.toFixed(2), ratio: +(night.lum.mean / day.lum.mean).toFixed(3), night: night.lum });
    check('the fixed high-quality ore is no brighter than the ordinary stone boulder rendered at the same midnight; stone stays dark too', stoneNight.night === 1 && stoneNight.lum.mean < 40 && night.lum.mean <= stoneNight.lum.mean * 1.05, { hqNightMean: +night.lum.mean.toFixed(2), stoneNightMean: +stoneNight.lum.mean.toFixed(2), hqToStone: +(night.lum.mean / stoneNight.lum.mean).toFixed(2) });
    const expectedCommon = { stone: [1, 1, 1], metal: [1, 1, 1], sulfur: [1, 1, 1] };
    const unchanged = ['stone', 'metal', 'sulfur'].every((k) => night.mats[k].color.every((v, i) => near(v, expectedCommon[k][i])) && near(night.mats[k].roughness, day.mats[k].roughness) && near(night.mats[k].metalness, day.mats[k].metalness));
    check('the fix is specific to high-quality ore: ordinary stone/metal/sulfur material parameters are unchanged after the night transition', unchanged && day.mats.high_quality_metal.roughness === 0.13 && night.mats.high_quality_metal.roughness === 0.86, { stone: night.mats.stone, metal: night.mats.metal, sulfur: night.mats.sulfur });

    const dawn = await measure('high_quality_metal', 0.25, null);
    check('returning from midnight to day restores the exact original polished values and bright rendered glints (no cumulative dimming)', dawn.night === 0 && near(dawn.hq.envMapIntensity, 2.15) && near(dawn.hq.emissiveIntensity, 0.34) && near(dawn.hq.roughness, 0.13) && near(dawn.hq.metalness, 0.9) && near(dawn.hq.clearcoat, 1) && dawn.hq.color.every((v) => near(v, 1)) && dawn.lum.mean > 140 && dawn.lum.mean > night.lum.mean * 5, { lum: dawn.lum, hq: dawn.hq });
    check('no page or console errors during the day/night rendering and pixel checks', errs.length === 0, errs.slice(0, 6));
  } catch (e) { console.error('FATAL', e); checks.push(false); }
  if (browser) await browser.close();
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length); process.exitCode = passed === checks.length ? 0 : 1;
})();
