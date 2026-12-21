// Per-area resource stewardship: 8x node density, comparable hemp, Perlin-
// weighted per-section targets, 60 s ready time and clear-space respawn for
// nodes, trees, and hemp. Run with a fresh project server on 8021.
'use strict';
const path = require('path');
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { Room } = require('../server/room');
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1900) : '')); };
  let browser; const errs = [];
  try {
    // Authoritative slot re-growth + durable state.
    const room = new Room('respawn_unit_' + Date.now()); clearInterval(room.timer);
    const c = { id: 'prespawn0001', name: 'Steward', color: '#9dd8ff', guestId: 'prespawn0001', guestName: 'Steward', guestColor: '#9dd8ff', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
    room.join(c); c.sent.length = 0;
    for (let k = 0; k < 20; k++) room.handleOp(c, { op: 'tree:hit', i: 7, hit: { point: [0, 1, 0] } });
    room.handleOp(c, { op: 'tree:gone', i: 7 });
    const deadTree = room.world.trees.get(7);
    room.handleOp(c, { op: 'tree:respawn', i: 7, x: 123.5, y: 77.25, z: -88.75, scale: 43.2, yaw: 1.25 });
    const liveTree = room.world.trees.get(7);
    check('room allows a felled/gone tree slot to regrow at the requested clear site and broadcasts authoritative alive state', deadTree.state === 'gone' && liveTree.state === 'alive' && liveTree.health === 20 && liveTree.respawned === true && liveTree.x === 123.5 && liveTree.z === -88.75 && c.sent.some((m) => m.t === 'tree:respawn' && m.i === 7 && m.x === 123.5), liveTree);
    const beforeDup = c.sent.length; room.handleOp(c, { op: 'tree:respawn', i: 7, x: -10, y: 1, z: 2, scale: 20, yaw: 0 });
    check('an alive tree slot cannot be overwritten or duplicated by a second respawn request', c.sent.length === beforeDup && liveTree.x === 123.5 && liveTree.state === 'alive', { sent: c.sent.length - beforeDup, x: liveTree.x });
    for (let k = 0; k < 14; k++) room.handleOp(c, { op: 'resource:hit', id: 'stone-9' });
    const deadNode = room.world.resources.get('stone-9');
    room.handleOp(c, { op: 'resource:respawn', id: 'stone-9', type: 'stone', x: -321.25, y: 61.5, z: 202.5, scale: 1.07 });
    const liveNode = room.world.resources.get('stone-9');
    check('a broken node slot regrows with full 14-hit health at the new valid position and type; alive-slot overwrite is rejected', deadNode.alive === false && liveNode.alive === true && liveNode.health === 14 && liveNode.hitsTaken === 0 && liveNode.x === -321.25 && liveNode.type === 'stone' && liveNode.respawned === true && c.sent.some((m) => m.t === 'resource:respawn' && m.id === 'stone-9'), liveNode);
    room.handleOp(c, { op: 'hemp:pick', id: 'hemp-12' });
    room.handleOp(c, { op: 'hemp:respawn', id: 'hemp-12', x: 52.5, y: 80.25, z: 91.75, scale: 0.95, yaw: 2.2 });
    const liveHemp = room.world.hemp.get('hemp-12');
    check('a harvested hemp id is restored once with its new site/rotation and can be picked again later', liveHemp.alive === true && liveHemp.respawned === true && liveHemp.x === 52.5 && liveHemp.yaw === 2.2 && c.sent.some((m) => m.t === 'hemp:respawn' && m.id === 'hemp-12'), liveHemp);
    const snap = room.snapshot(), restored = new Room('respawn_restore'); clearInterval(restored.timer); restored.restoreState(JSON.parse(JSON.stringify(room.exportState())));
    check('all three relocated alive records survive export/restore and appear with new coordinates in a late-join snapshot', restored.world.trees.get(7).x === 123.5 && restored.world.resources.get('stone-9').alive === true && restored.world.hemp.get('hemp-12').x === 52.5 && snap.resources.some((r) => r.id === 'stone-9' && r.alive && r.x === -321.25) && snap.hemp.some((r) => r.id === 'hemp-12' && r.alive && r.x === 52.5) && snap.trees.some((r) => r.i === 7 && r.state === 'alive' && r.x === 123.5), { tree: restored.world.trees.get(7), node: restored.world.resources.get('stone-9'), hemp: restored.world.hemp.get('hemp-12') });
    room.leave(c); clearInterval(room.timer); clearInterval(restored.timer);

    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const page = await browser.newPage(); await page.setViewport({ width: 1280, height: 720 });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message)); page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    const ev = (fn, ...args) => page.evaluate(fn, ...args);
    await page.goto(`${BASE}/index.html?room=respawn_browser_${Date.now()}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.respawn && window.__island.multiplayer.online === true', { timeout: 120000 }); await sleep(750);
    await page.mouse.click(640, 360); await sleep(300);

    const base = await ev(() => { const I=__island, S=I.respawn.snapshot(); const nodes=I.resourceNodes, by={}; for(const n of nodes)by[n.type]=(by[n.type]||0)+1; const cats={}; for(const x of S){ const k=x.category; cats[k]??={sections:0,target:0,alive:0,min:1e9,max:0}; const c=cats[k]; c.sections++; c.target+=x.target; c.alive+=x.alive; c.min=Math.min(c.min,x.target); c.max=Math.max(c.max,x.target); } return { nodes:nodes.length,by,hemp:I.hemp.bushes.length,trees:I.trees.length,deficits:S.reduce((a,x)=>a+x.deficit,0),sections:I.respawn.snapshot().length,delay:I.respawn.delayMs,cell:I.respawn.cellSize,cats,stats:I.respawn.stats }; });
    const commonSum = base.by.stone + base.by.metal + base.by.sulfur;
    check('ore node density is now about eight times the recorded 246-node baseline (~1968) and hemp is about the same amount as nodes', base.nodes >= 1968 && base.nodes <= 2250 && base.by.stone > 550 && base.by.metal > 550 && base.by.sulfur > 550 && base.by.high_quality_metal > 80 && Math.abs(base.hemp - base.nodes) / base.nodes < .08, { nodes: base.nodes, hemp: base.hemp, by: base.by, multiple: +(base.nodes / 246).toFixed(2) });
    check('every initial resource is counted into 450 m sections with zero deficit and a 60-second readiness delay', base.sections >= 700 && base.deficits === 0 && base.delay === 60000 && base.cell === 450 && base.stats.requests === 0 && Object.values(base.cats).every((c) => c.alive === c.target && c.target > 0), { sections: base.sections, delay: base.delay, cats: base.cats });
    check('section targets are strongly non-uniform (Perlin-driven clear/dense pattern), not a flat per-cell quota: tree targets range from a few to >100 per section while nodes and hemp also vary', base.cats['tree:0'].max >= 100 && base.cats['tree:0'].min <= 3 && base.cats['tree:0'].max >= base.cats['tree:0'].min * 20 && base.cats['node:stone'].max >= base.cats['node:stone'].min * 6 && base.cats['hemp'].max >= base.cats['hemp'].min * 10, { pine: base.cats['tree:0'], stone: base.cats['node:stone'], hemp: base.cats['hemp'] });

    // Area clearance against actual building colliders.
    const blocked = await ev(() => { const I=__island, B=I.build; B.exitBuild(); while(B.pieces.length)B.removePieceById(B.pieces[0].id); const f=B.placeAt('foundation_sq',{type:'foundation_sq',x:300,z:-500,yaw:0}); const w=B.placeAt('wall',{type:'wall',fid:f.piece.id,e:2}); return { ok:f.ok&&w.ok, onFoundation:resourceSpotClear(300,-500,0.45), insideWall:resourceSpotClear(300,-498.5,0.45), open:resourceSpotClear(290,-490,0.45) }; });
    check('respawning uses the live collider grid: a foundation/wall site is rejected as occupied while adjacent open ground is clear', blocked.ok && blocked.onFoundation === false && blocked.insideWall === false && blocked.open === true, blocked);
    await ev(() => { const I=__island; while(I.build.pieces.length)I.build.removePieceById(I.build.pieces[0].id); });

    // Hemp: forage a real bush, check delay then revival at a new green site.
    const h0 = await ev(() => { const I=__island, b=I.hemp.bushes.find((x)=>x.alive); const old={id:b.id,x:b.x,z:b.z,y:b.y,scale:b.scale}; I.hemp.pick(b.id); return { old, alive:b.alive,deadAt:!!b.deadAt,cloth:I.inventory.slots.filter((s)=>s&&s.id==='cloth').reduce((n,s)=>n+s.count,0) }; });
    await ev(() => __island.respawn.advance(30)); await sleep(300);
    const earlyH = await ev((id) => { const I=__island,b=I.hemp.bushes.find((n)=>n.id===id);return { alive:b.alive,pending:I.respawn.pending,replaced:I.respawn.stats.replacedHemp }; }, h0.old.id);
    await ev(() => __island.respawn.advance(31));
    const hempBack = await page.waitForFunction((id) => { const I=__island,b=I.hemp.bushes.find((n)=>n.id===id); return b.alive && I.respawn.stats.replacedHemp>=1; }, { timeout: 4000 }, h0.old.id).then(() => true).catch(() => false);
    const h1 = await ev(({id,old}) => { const I=__island,b=I.hemp.bushes.find((n)=>n.id===id),m=new THREE.Matrix4(); b.mesh.getMatrixAt(b.inst,m); return { x:b.x,y:b.y,z:b.z,scale:b.scale,alive:b.alive,green:isGreenGround(b.x,b.z,0.42),moved:Math.hypot(b.x-old.x,b.z-old.z),hasOriginal:!!b.respawnOriginal,matrixVisible:new THREE.Vector3().setFromMatrixScale(m).x>0,stats:I.respawn.stats }; }, {id:h0.old.id,old:h0.old});
    check('a harvested hemp waits out the 60s ready time, then the room broadcasts its new alive instance at a relocated grassy site; the cloth reward was already granted', h0.cloth === 10 && earlyH.alive === false && earlyH.replaced === 0 && hempBack && h1.alive && h1.green && h1.moved > 1 && h1.matrixVisible && h1.stats.replacedHemp === 1 && h1.stats.requests >= 1, { h0, earlyH, h1 });

    // Ore node: genuinely break a full-health node with 14 real pickaxe hits.
    const n0 = await ev(async () => { const I=__island, sleep=(ms)=>new Promise(r=>setTimeout(r,ms)); I.inventory.setLocked(true); const n=I.resourceNodes.find((x)=>x.type==='stone'&&x.alive); I.warp(n.x+2.65,n.z+0.15); await sleep(330); I.tick(.001); const eye=I.camera.position; I.setYaw(Math.atan2(-(n.x-eye.x),-(n.z-eye.z))); I.setPitch(Math.atan2(n.mesh.position.y+.05-eye.y,Math.hypot(n.x-eye.x,n.z-eye.z)||1)); I.tick(.001); await sleep(300); for(let k=0;k<14;k++)I.pickaxeHit(); return { id:n.id,type:n.type,old:{x:n.x,y:n.y,z:n.z},alive:n.alive,health:n.health,hits:n.hitsTaken,deadAt:!!n.deadAt,meshOut:!I.scene.children.includes(n.mesh) }; });
    await sleep(450);
    check('a real full-health stone node breaks after 14 actual pickaxe hits, leaves scene/colliders, and records its death time for the respawn clock', n0.alive === false && n0.health === 0 && n0.hits === 14 && n0.deadAt && n0.meshOut, n0);
    await ev(() => __island.respawn.advance(61));
    const nodeBack = await page.waitForFunction((id) => { const I=__island,n=I.resourceNodes.find((x)=>x.id===id); return n.alive && I.respawn.stats.replacedNodes>=1; }, { timeout: 4000 }, n0.id).then(() => true).catch(() => false);
    const n1 = await ev((id) => { const I=__island,n=I.resourceNodes.find((x)=>x.id===id);return { id:n.id,kind:n.kind,alive:n.alive,health:n.health,max:n.maxHealth,hits:n.hitsTaken,x:n.x,y:n.y,z:n.z,scale:n.scale,moved:Math.hypot(n.x-I.resourceNodes.find(x=>x.id===id).respawnOriginal.x,n.z-n.respawnOriginal.z),inScene:!!n.mesh.parent,colliderIn:I.colliders.includes(n.collider),meshPos:n.mesh.position.toArray(),gridClear:resourceSpotClear(n.x,n.z,0.2),stats:I.respawn.stats }; }, n0.id);
    check('after its ready time the same stone node ID regrows at a relocated clear, green site with full health, a live rendered mesh and a fresh collider shape in the grid', nodeBack && n1.alive && n1.health === 14 && n1.max === 14 && n1.hits === 0 && n1.kind === 'stone' && n1.moved > 1 && n1.inScene && n1.colliderIn && Math.abs(n1.meshPos[1] - (n1.y + .47 * n1.scale)) < 1e-4 && n1.stats.replacedNodes === 1, { n0, n1 });

    // Tree: real axe hits to felling, wait for shrink-away, then regrow slot.
    const t0 = await ev(async () => { const I=__island,sleep=(ms)=>new Promise(r=>setTimeout(r,ms)); const t=I.trees.find((x)=>x.state==='alive'&&!I.trees.some((y)=>y!==x&&Math.hypot(y.base.x-x.base.x,y.base.z-x.base.z)<12)); window.__rTree=t; let dx=I.cabin.x-24-t.base.x,dz=I.cabin.z-t.base.z;const l=Math.hypot(dx,dz)||1;dx/=l;dz/=l;const D=.3*t.scale+1.2;I.warp(t.base.x+dx*D,t.base.z+dz*D);await sleep(350);I.tick(.001);const eye=I.camera.position;I.setYaw(Math.atan2(-(t.base.x-eye.x),-(t.base.z-eye.z)));I.setPitch(0);I.tick(.001);await sleep(320);let guard=0;while(t.health>0&&guard++<30)I.chopHit();return { i:t.netIndex,sp:t.sp,old:{x:t.base.x,y:t.base.y,z:t.base.z,scale:t.scale},health:t.health,state:t.state,guard,deadAt:!!t.deadAt }; });
    check('a real 20-hit axe felling starts the existing falling animation and marks the slot for later stewardship', t0.health === 0 && t0.state === 'falling' && t0.guard === 20 && t0.deadAt, t0);
    const gone = await page.waitForFunction((i) => __island.trees[i].state === 'gone', { timeout: 10000 }, t0.i).then(() => true).catch(() => false);
    await sleep(250); await ev(() => __island.respawn.advance(61));
    const treeBack = await page.waitForFunction((i) => { const I=__island,t=I.trees[i]; return t.state==='alive' && I.respawn.stats.replacedTrees>=1; }, { timeout: 5000 }, t0.i).then(() => true).catch(() => false);
    const t1 = await ev((i) => { const I=__island,t=I.trees[i], a=t.mesh.instanceMatrix.array, off=t.inst*16, m=new THREE.Matrix4(); t.mesh.getMatrixAt(t.inst,m); const sc=new THREE.Vector3().setFromMatrixScale(m); return { i:t.netIndex,sp:t.sp,state:t.state,health:t.health,scale:t.scale,x:t.base.x,y:t.base.y,z:t.base.z,moved:Math.hypot(t.base.x-t.respawnOriginal.base.x,t.base.z-t.respawnOriginal.base.z),colR:t.col.r,colX:t.col.x,colliderIn:I.colliders.includes(t.col),instScale:m.elements.slice(0,0)||sc.toArray(),matrixVisible:sc.x>1,colTop:t.col.topY,stats:I.respawn.stats }; }, t0.i);
    check('after the fall and ready time the room revives the same tree slot/species at a new Perlin-weighted clear coordinate with full chop health, visible instanced matrix and restored trunk collider', gone && treeBack && t1.state === 'alive' && t1.health === 20 && t1.sp === t0.sp && t1.scale > 1 && t1.moved > 1 && t1.matrixVisible && t1.colR > 0 && t1.colX === t1.x && t1.colliderIn && t1.stats.replacedTrees === 1 && t1.stats.replacedNodes === 1 && t1.stats.replacedHemp === 1, { gone, t0, t1 });

    // Late join sees moved living records restored from the room snapshot.
    const late = await browser.newPage(); await late.setViewport({ width: 1280, height: 720 }); late.on('pageerror', (e) => errs.push('LATE PAGEERROR ' + e.message));
    await late.goto(`${BASE}/index.html?room=${await ev(() => __island.multiplayer.room)}&name=Late`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await late.waitForFunction('window.__island && window.__island.respawn && __island.multiplayer.online === true', { timeout: 120000 }); await sleep(450);
    const seen = await late.evaluate(({ni,hi,ti}) => { const I=__island,n=I.resourceNodes.find(x=>x.id===ni),h=I.hemp.bushes.find(x=>x.id===hi),t=I.trees[ti];return { node:n.alive&&n.x===n.respawnOriginal?.x?false:n.alive,nodeX:n.x,nodeAlive:n.alive,nodeIn:!!n.mesh.parent,hempAlive:h.alive,hempX:h.x,hempVisible:new THREE.Vector3().setFromMatrixScale(new THREE.Matrix4().extractRotation(h.mesh.matrixWorld)).length()>-1,tree:t.state==='alive',treeX:t.base.x,nodeStats:I.respawn.stats }; }, {ni:n0.id,hi:h0.old.id,ti:t0.i});
    check('a late real browser client receives the respawned node, hemp and tree positions in its welcome snapshot rather than the original baseline', seen.nodeAlive && Math.abs(seen.nodeX - n1.x) < .01 && seen.nodeIn && seen.hempAlive && Math.abs(seen.hempX - h1.x) < .01 && seen.tree && Math.abs(seen.treeX - t1.x) < .01, { seen, expect: { nodeX: n1.x, hempX: h1.x, treeX: t1.x } });
    check('no page or console errors during the respawn checks', errs.length === 0, errs.slice(0, 6));
  } catch (e) { console.error('FATAL', e); checks.push(false); }
  if (browser) await browser.close();
  const passed = checks.filter(Boolean).length; console.log((passed === checks.length ? 'ALL PASS ' : 'FAILED ') + passed + '/' + checks.length); process.exitCode = passed === checks.length ? 0 : 1;
})();
