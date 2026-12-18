// Headless walk regression tests for the collision shapes.
// Each test teleports the player, walks into something, and checks where the
// body ended up.  Run: node dbg/collide.js
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  page.on('console', (m) => { if (m.type() === 'error') console.log('PAGE ERR', m.text()); });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.colliders', { timeout: 60000 });

  const out = await page.evaluate(async () => {
    const isl = window.__island;
    const { pos, vel } = isl.player;
    const { keys, setYaw, sampleTerrain, colliders } = isl;
    const PR = 0.6;
    const H = 1.8;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const hold = async (ms) => { keys['KeyW'] = true; await sleep(ms); keys['KeyW'] = false; };

    const polyDist = (poly, x, z) => {
      let best = Infinity;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const ex = b[0] - a[0], ez = b[1] - a[1];
        const l2 = ex * ex + ez * ez;
        let t = l2 > 1e-12 ? ((x - a[0]) * ex + (z - a[1]) * ez) / l2 : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const dx = x - (a[0] + ex * t), dz = z - (a[1] + ez * t);
        const d2 = dx * dx + dz * dz;
        if (d2 < best) best = d2;
      }
      return Math.sqrt(best);
    };
    const polysOf = (c, feet) => {
      if (c.levels) return c.levels.filter((l) => l.y >= feet && l.y <= feet + H).map((l) => l.poly);
      return [c.poly];
    };
    const bodyDist = (c) => {
      const feet = sampleTerrain(pos.x, pos.z);
      let best = Infinity;
      for (const poly of polysOf(c, feet)) best = Math.min(best, polyDist(poly, pos.x, pos.z));
      return best;
    };
    const rayExit = (poly, cx, cz, dx, dz) => {
      let best = Infinity;
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i], b = poly[(i + 1) % poly.length];
        const ex = b[0] - a[0], ez = b[1] - a[1];
        const den = dx * ez - dz * ex;
        if (Math.abs(den) < 1e-12) continue;
        const ax = a[0] - cx, az = a[1] - cz;
        const t = (ax * ez - az * ex) / den;
        const u = (ax * dz - az * dx) / den;
        if (t > 1e-6 && u >= -1e-6 && u <= 1 + 1e-6 && t < best) best = t;
      }
      return best;
    };
    const boundaryAlong = (c, dx, dz) => {
      let best = -Infinity;
      for (const poly of (c.levels ? c.levels.map((l) => l.poly) : [c.poly])) {
        const e = rayExit(poly, c.x, c.z, dx, dz);
        if (Number.isFinite(e) && e > best) best = e;
      }
      return best;
    };

    const res = {};

    // --- A: trunk blocks at its radius + body radius ---------------------
    const tree = colliders.find((c) => c.t === 0 && c.r < 2.2 && c.r > 1.4 && Math.hypot(c.x, c.z) < 3000);
    if (tree) {
      pos.set(tree.x + 12, sampleTerrain(tree.x + 12, tree.z), tree.z);
      vel.set(0, 0, 0);
      setYaw(Math.PI / 2);
      await hold(1400);
      const d = Math.hypot(pos.x - tree.x, pos.z - tree.z);
      res.trunk = { ok: d >= tree.r + PR - 0.05, d: +d.toFixed(2), need: +(tree.r + PR).toFixed(2) };
    }

    // --- B: boulder blocks where the body-height silhouette is ------------
    const rock = colliders.find((c) => c.t === 3 && c.levels && c.levels.length > 4);
    if (rock) {
      const a = 0.7, dx = Math.cos(a), dz = Math.sin(a);
      const edge = boundaryAlong(rock, dx, dz);
      const r0 = edge + 5;
      pos.set(rock.x + dx * r0, sampleTerrain(rock.x + dx * r0, rock.z + dz * r0), rock.z + dz * r0);
      vel.set(0, 0, 0);
      setYaw(Math.atan2(-(rock.x - pos.x), -(rock.z - pos.z)));
      await hold(2400);
      const d = bodyDist(rock);
      res.boulder = {
        ok: d >= PR - 0.06 && Math.hypot(pos.x - rock.x, pos.z - rock.z) < edge + PR + 1,
        bodyDist: +d.toFixed(2), need: PR, edge: +edge.toFixed(2),
      };
    }

    // --- C: a trunk's flat end blocks at the cut face, not a radius past it
    const log = colliders.find((c) => c.t === 2 && c.r0 > 1.8);
    if (log) {
      // approach along the log's axis
      const dx = log.hx, dz = log.hz;
      const edge = boundaryAlong(log, dx, dz);
      const r0 = edge + 5;
      pos.set(log.x + dx * r0, sampleTerrain(log.x + dx * r0, log.z + dz * r0), log.z + dz * r0);
      vel.set(0, 0, 0);
      setYaw(Math.atan2(-(log.x - pos.x), -(log.z - pos.z)));
      await hold(2400);
      const d = bodyDist(log);
      res.logEnd = {
        ok: d >= PR - 0.06 && Math.hypot(pos.x - log.x, pos.z - log.z) < edge + PR + 1,
        bodyDist: +d.toFixed(2), need: PR, edge: +edge.toFixed(2),
      };
    }

    // --- D: step over a thin branch --------------------------------------
    const thin = colliders
      .filter((c) => c.t === 2 && c.r0 < 1.0)
      .sort((a, b) => a.r0 - b.r0)[0];
    if (thin) {
      const a = Math.atan2(-thin.hx, -thin.hz); // forward along +axis
      const sx = thin.x - thin.hx * 6, sz = thin.z - thin.hz * 6;
      pos.set(sx, sampleTerrain(sx, sz), sz);
      vel.set(0, 0, 0);
      setYaw(a);
      await hold(1200);
      const u = Math.max(-thin.hl, Math.min(thin.hl, (pos.x - thin.x) * thin.hx + (pos.z - thin.z) * thin.hz));
      res.branch = { ok: u > 0.5, u: +u.toFixed(2) };
    }

    // --- E: steep slope blocks climbing ----------------------------------
    let steep = null;
    outer:
    for (let x = -3000; x <= 3000; x += 60) {
      for (let z = -3000; z <= 3000; z += 60) {
        const gx = (sampleTerrain(x + 2, z) - sampleTerrain(x - 2, z)) / 4;
        const gz = (sampleTerrain(x, z + 2) - sampleTerrain(x, z - 2)) / 4;
        if (Math.hypot(gx, gz) > 1.0) { steep = [x, z, gx, gz]; break outer; }
      }
    }
    if (steep) {
      const [sx, sz, gx, gz] = steep;
      const h0 = sampleTerrain(sx, sz);
      pos.set(sx, h0, sz);
      vel.set(0, 0, 0);
      setYaw(Math.atan2(-gx, -gz)); // face straight uphill
      await hold(1200);
      const dhUp = sampleTerrain(pos.x, pos.z) - h0;
      const horizUp = Math.hypot(pos.x - sx, pos.z - sz);
      res.slope = {
        ok: Math.abs(dhUp) < 0.5 && horizUp < 0.5,
        dh: +dhUp.toFixed(2), horiz: +horizUp.toFixed(2),
      };

      // Along the contour the same player must still be able to move.
      pos.set(sx, h0, sz);
      vel.set(0, 0, 0);
      setYaw(Math.atan2(-gz, gx)); // forward perpendicular to the gradient
      await hold(1200);
      const dhSide = sampleTerrain(pos.x, pos.z) - h0;
      const horizSide = Math.hypot(pos.x - sx, pos.z - sz);
      res.contour = { ok: horizSide > 3 && Math.abs(dhSide) < 2.5, dh: +dhSide.toFixed(2), horiz: +horizSide.toFixed(2) };
    }

    return res;
  });

  console.log(JSON.stringify(out, null, 2));
  const pass = Object.values(out).every((r) => r.ok);
  console.log(pass ? 'ALL PASS' : 'FAIL');
  await browser.close();
  process.exit(pass ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
