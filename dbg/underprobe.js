const fs = require('fs');
const puppeteer = require('./virtual_input');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL = 'http://localhost:8021/index.html';
const OUT = 'C:\\Users\\Osman\\Documents\\deepseek-harness\\default-workspace\\qwen4-local\\test_qwen_proj';

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE,
    headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction('window.__island && window.__island.treePositions', { timeout: 60000 });

  const shots = await page.evaluate(async () => {
    const THREE = await import('three');
    const isl = window.__island;
    const P = isl.treePositions[30]; // a tree inside a patch

    const render = (cam) => {
      isl.renderer.render(isl.scene, cam);
      return isl.renderer.domElement.toDataURL('image/png');
    };

    // 1) Low eye-level view 25 m away, pitched up at the canopy: what a
    //    walker sees of the tier undersides.
    const low = new THREE.PerspectiveCamera(72, 1.6, 0.1, 20000);
    const lx = P.x + 25, lz = P.z + 25;
    low.position.set(lx, isl.sampleTerrain(lx, lz) + 1.7, lz);
    low.lookAt(P.x, P.y + 35, P.z);
    low.updateProjectionMatrix();
    const lowUrl = render(low);

    // 2) Directly under the tree, looking straight up: the base faces of the
    //    stacked cones must read solid, not sky.
    const up = new THREE.PerspectiveCamera(90, 1.6, 0.1, 20000);
    up.position.set(P.x, isl.sampleTerrain(P.x, P.z) + 0.4, P.z);
    up.lookAt(P.x, up.position.y + 60, P.z);
    up.updateProjectionMatrix();
    const upUrl = render(up);

    // 3) Ground-level view of the first boulder sample, 30 m away.
    const B = isl.boulderPositions[0];
    const rock = new THREE.PerspectiveCamera(72, 1.6, 0.1, 20000);
    rock.position.set(B.x + 30, isl.sampleTerrain(B.x + 30, B.z + 30) + 1.7, B.z + 30);
    rock.lookAt(B.x, B.y + 8, B.z);
    rock.updateProjectionMatrix();
    const rockUrl = render(rock);

    return {
      lowUrl, upUrl, rockUrl,
      tree: [P.x, P.y, P.z].map((v) => +v.toFixed(2)),
      boulder: [B.x, B.y, B.z].map((v) => +v.toFixed(2)),
    };
  });

  fs.writeFileSync(OUT + '\\preview_lowtree.png', Buffer.from(shots.lowUrl.split(',')[1], 'base64'));
  fs.writeFileSync(OUT + '\\preview_under.png', Buffer.from(shots.upUrl.split(',')[1], 'base64'));
  fs.writeFileSync(OUT + '\\preview_boulder.png', Buffer.from(shots.rockUrl.split(',')[1], 'base64'));
  console.log(JSON.stringify(shots.tree ? { tree: shots.tree, boulder: shots.boulder } : shots));
  await browser.close();
})().catch((e) => { console.error('FATAL', e); process.exit(1); });