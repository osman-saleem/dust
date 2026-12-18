// Verification probes for the new tree species + thrown-item physics.
// Run: node dbg/feat.js   (expects http://localhost:8021 already serving)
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
  await page.setViewport({ width: 900, height: 620 });
  const errs = [];
  page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island', { timeout: 60000 });

  const r = await page.evaluate(async () => {
    const isl = window.__island;
    const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
    const res = {};

    // ================= Part 1: four species, all chopable =================
    res.speciesIds = isl.species.map((s) => s.id);
    res.spCounts = isl.treeSpCounts;

    const face = (tx, tz) =>
      isl.setYaw(Math.atan2(-(tx - isl.player.pos.x), -(tz - isl.player.pos.z)));

    // Isolated = no other alive tree within 7 m (so a chop ray aimed at the
    // target cannot be intercepted by a neighbour).
    const cell = 8;
    const grid = new Map();
    for (const t of isl.trees) {
      if (t.state !== 'alive') continue;
      const k = Math.floor(t.base.x / cell) + ',' + Math.floor(t.base.z / cell);
      let a = grid.get(k);
      if (!a) { a = []; grid.set(k, a); }
      a.push(t);
    }
    const isolated = (t) => {
      const cx = Math.floor(t.base.x / cell), cz = Math.floor(t.base.z / cell);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const a = grid.get((cx + i) + ',' + (cz + j)) || [];
        for (const o of a) {
          if (o === t) continue;
          if (Math.hypot(o.base.x - t.base.x, o.base.z - t.base.z) < 7) return false;
        }
      }
      return true;
    };
    const pickIsolated = (sp) =>
      isl.trees.find((t) => t.sp === sp && t.state === 'alive' && isolated(t)) ||
      isl.trees.find((t) => t.sp === sp && t.state === 'alive');

    const chopTree = async (t) => {
      const bx = t.base.x, bz = t.base.z;
      const dx = bx - isl.player.pos.x, dz = bz - isl.player.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      isl.warp(bx - (dx / d) * 2.6, bz - (dz / d) * 2.6);
      face(bx, bz);
      for (let i = 0; i < 45 && t.state === 'alive'; i++) {
        if (!isl.swinging) isl.swing();
        await sleep(430);
      }
      const fell = t.state; // 'falling' means the shared fall animation took over
      const t0 = performance.now();
      while (t.state === 'falling' && performance.now() - t0 < 8000) await sleep(100);
      // collapsed instances: zero scale/translation in the species' trunk mesh
      const arr = t.mesh.instanceMatrix.array;
      const o = t.inst * 16;
      const collapsed = arr[o] === 0 && arr[o + 12] === 0 && arr[o + 14] === 0;
      return { fell, gone: t.state, collapsed };
    };

    isl.inventory.setLocked(true);
    isl.inventory.selectHotbar(0); // equip the axe so swings are allowed
    res.chop = {};
    for (let sp = 0; sp < 4; sp++) {
      const id = res.speciesIds[sp];
      const t = pickIsolated(sp);
      if (!t) { res.chop[id] = { ok: false, note: 'no alive trees' }; continue; }
      const c = await chopTree(t);
      res.chop[id] = {
        ok: c.fell === 'falling' && c.gone === 'gone' && c.collapsed,
        fell: c.fell, state: c.gone, collapsed: c.collapsed,
      };
    }

    // ================= Part 2: drag-out throws with physics ==============
    // scan widely for a flat patch; fall back to the flattest site found
    const flat = () => {
      let best = null, bestVar = Infinity;
      for (let r = 0; r <= 400; r += 8) {
        for (let k = 0; k < 32; k++) {
          const a = (k * Math.PI) / 16;
          const x = Math.cos(a) * r, z = Math.sin(a) * r;
          let mn = Infinity, mx = -Infinity;
          for (let j = 0; j < 8; j++) {
            const aa = (j * Math.PI) / 4;
            const hh = isl.sampleTerrain(x + Math.cos(aa) * 4, z + Math.sin(aa) * 4);
            mn = Math.min(mn, hh); mx = Math.max(mx, hh);
          }
          const v = mx - mn;
          if (v <= 0.1) return { x, z };
          if (v < bestVar) { bestVar = v; best = { x, z }; }
        }
      }
      return best;
    };

    const site = flat();
    isl.warp(site.x, site.z);
    isl.setPitch(0);
    const yaw = 0.7;
    isl.setYaw(yaw);
    const fwd = { x: -Math.sin(yaw), z: -Math.cos(yaw) };
    isl.inventory.slots[3] = { id: 'wood', count: 5 };
    const p0 = { x: isl.player.pos.x, y: isl.player.pos.y, z: isl.player.pos.z };
    isl.inventory.throwItem(3);
    await sleep(160);
    const it0 = isl.inventory.dropped[isl.inventory.dropped.length - 1];
    const m0 = it0.mesh.position;
    const dh = Math.hypot(m0.x - p0.x, m0.z - p0.z);
    const dhFwd = (m0.x - p0.x) * fwd.x + (m0.z - p0.z) * fwd.z;
    res.throwEarly = {
      spawned: !!it0,
      near: dh < 2.0, dh: +dh.toFixed(2),
      forward: dhFwd > 0.5, dhFwd: +dhFwd.toFixed(2),
      rose: m0.y > p0.y + 0.3, dy: +(m0.y - p0.y).toFixed(2),
      airborne: !it0.sleeping,
    };
    // settle
    await sleep(2600);
    const it = isl.inventory.dropped.find((d) => d.id === 'wood' && d.sleeping);
    res.throwLanded = null;
    if (it) {
      const gy = isl.groundAt(it.mesh.position.x, it.mesh.position.z);
      const dist = Math.hypot(it.mesh.position.x - p0.x, it.mesh.position.z - p0.z);
      res.throwLanded = {
        sleeping: true,
        onGround: Math.abs(it.mesh.position.y - (gy + 0.12)) < 0.08,
        dyOffGround: +(it.mesh.position.y - (gy + 0.12)).toFixed(3),
        notTeleported: dist < 12, dist: +dist.toFixed(2),
        stopped: it.vel.x === 0 && it.vel.z === 0 && it.vel.y === 0,
      };
    } else {
      res.throwLanded = { sleeping: false };
    }

    // ---- thrown at a tree: must collide, not pass through ----------------
    const tt = pickIsolated(0); // pine
    if (tt) {
      const bx = tt.base.x, bz = tt.base.z;
      const dx = bx - isl.player.pos.x, dz = bz - isl.player.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      // stand 3 m out on the far side from the open spot we already are
      isl.warp(bx - (dx / d) * 3.0, bz - (dz / d) * 3.0);
      face(bx, bz);
      // the previous throw consumed the slot; refill before throwing again
      isl.inventory.slots[3] = { id: 'wood', count: 5 };
      const before = isl.inventory.dropped.length;
      isl.inventory.throwItem(3);
      await sleep(2200);
      const newIt = isl.inventory.dropped[before];
      if (newIt) {
        const m = newIt.mesh.position;
        const axisD = Math.hypot(m.x - bx, m.z - bz);
        const trunkR = tt.col.r;
        res.throwAtTree = {
          hit: newIt.sleeping && axisD >= trunkR * 0.8 && axisD <= trunkR + 1.5,
          axisD: +axisD.toFixed(2),
          trunkR: +trunkR.toFixed(2),
          sleeping: newIt.sleeping,
          onGround: Math.abs(m.y - (isl.groundAt(m.x, m.z) + 0.12)) < 0.08,
        };
      } else {
        res.throwAtTree = { hit: false, note: 'no item' };
      }
    }

    // ---- screenshots: one per species + the landed throw -----------------
    // the chop loop runs long enough for the 90 s day cycle to reach night;
    // force noon so the shots show true canopy colours
    isl.setDayTime(0.25);
    res.shots = [];
    for (let sp = 0; sp < 4; sp++) {
      const t = pickIsolated(sp);
      if (!t) continue;
      const bx = t.base.x, bz = t.base.z;
      const dx = bx - isl.player.pos.x, dz = bz - isl.player.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      isl.warp(bx - (dx / d) * 22, bz - (dz / d) * 22);
      face(bx, bz);
      isl.setPitch(0.06);
      await sleep(120);
      res.shots.push('tree_' + res.speciesIds[sp]);
    }
    return res;
  });

  console.log(JSON.stringify(r, null, 2));
  if (errs.length) {
    console.log('PAGE ERRORS:', errs.slice(0, 10).join('\n'));
  }

  // species shots
  for (const name of r.shots || []) {
    // reposition and capture, one frame at a time
    await page.evaluate((n) => {
      const isl = window.__island;
      const sp = ['pine', 'birch', 'maple', 'spruce'].indexOf(n.slice(5));
      const t = isl.trees.find((x) => x.sp === sp && x.state === 'alive');
      if (!t) return;
      const dx = t.base.x - isl.player.pos.x, dz = t.base.z - isl.player.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      isl.warp(t.base.x - (dx / d) * 22, t.base.z - (dz / d) * 22);
      isl.setYaw(Math.atan2(-dx, -dz));
      isl.setPitch(0.06);
    }, name);
    await page.screenshot({ path: __dirname + '/feat_' + name + '.png' });
  }
  // throw screenshot: look back at the landed item
  await page.evaluate(() => {
    const isl = window.__island;
    isl.setDayTime(0.25);
    const it = isl.inventory.dropped[isl.inventory.dropped.length - 1];
    if (!it) return;
    const p = it.mesh.position;
    isl.warp(p.x - 2.2, p.z);
    isl.setYaw(Math.atan2(-(p.x - isl.player.pos.x), -(p.z - isl.player.pos.z)));
    isl.setPitch(-0.25);
  });
  await page.screenshot({ path: __dirname + '/feat_throw.png' });
  console.log('screenshots: dbg/feat_tree_*.png, dbg/feat_throw.png');

  const checks = [
    ['four species spawn (pine/birch/maple/spruce)',
      r.spCounts && r.spCounts.every((n) => n > 200) && r.speciesIds.join(',') === 'pine,birch,maple,spruce'],
    ['each species is felled by the same fall animation',
      r.chop && ['pine', 'birch', 'maple', 'spruce'].every((id) => r.chop[id] && r.chop[id].ok)],
    ['throw leaves the hand near the player, forward, airborne',
      r.throwEarly && r.throwEarly.spawned && r.throwEarly.near && r.throwEarly.forward && r.throwEarly.rose && r.throwEarly.airborne],
    ['thrown item falls, lands on the ground and stops',
      r.throwLanded && r.throwLanded.sleeping && r.throwLanded.onGround && r.throwLanded.notTeleported && r.throwLanded.stopped],
    ['thrown item collides with a tree instead of passing through',
      r.throwAtTree && r.throwAtTree.hit && r.throwAtTree.onGround],
    ['no page errors while running', errs.length === 0],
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