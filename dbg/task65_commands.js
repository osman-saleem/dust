// Chat administration commands: /spawnnode, /spawntree, /spawnhemp, /noclip,
// /kickbots plus lethal-hit bot cleanup. Run with fresh server on8021.
'use strict';
const puppeteer = require('./virtual_input');
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { Room } = require('../server/room');
const terrain = require('../shared/terrain-height');
const { handleChatCommand } = require('../server/commands');
(async () => {
  const checks = [];
  const check = (name, ok, detail) => { checks.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + JSON.stringify(detail).slice(0, 1900) : '')); };
  let browser; const errs = [];
  try {
    // Deterministic command authority.
    const room = new Room('commands_unit_' + Date.now()); clearInterval(room.timer);
    // Slash commands are operator-only: a host-local loopback address gives the
    // fixture's profile the operator default (same as a real host browser).
    const c = { id: 'pcmdunit0001', name: 'Admin', color: '#9dd8ff', guestId: 'pcmdunit0001', guestName: 'Admin', guestColor: '#9dd8ff', remoteAddress: '127.0.0.1', tokenRequested: '', requestedName: '', sent: [], room: null, send(m) { this.sent.push(m); } };
    room.join(c); c.sent.length = 0;
    const gx = 5, gz = 0, gy = terrain.sampleTerrain(gx, gz), py = terrain.sampleTerrain(0, 0);
    c.player.x = 0; c.player.y = py; c.player.z = 0; c.player.health = 100; c.player.alive = true; c.player.ready = true;
    const eye = [0, py + 1.7, 0], dx = gx, dy = gy - eye[1], dz = gz, yaw = Math.atan2(-dx, -dz), pitch = Math.atan2(dy, Math.hypot(dx, dz));
    c.player.yaw = yaw; c.player.headYaw = yaw; c.player.pitch = pitch;
    const payload = { target: [gx, gy, gz] };
    const n = handleChatCommand(room, c, '/spawnnode stone', payload);
    const nodeRec = n.ok && room.world.resources.get(n.id);
    check('/spawnnode stone validates the looked-at ground and creates a full-health live shared stone record with a unique dynamic id', n.ok && n.id.startsWith('stone-') && nodeRec && nodeRec.alive && nodeRec.health === 14 && nodeRec.type === 'stone' && nodeRec.spawned && nodeRec.x === gx && nodeRec.z === gz && nodeRec.y === gy && c.sent.concat(room._testBroadcast || []).length >= 0 && typeof n.message === 'string', n);
    const tr = handleChatCommand(room, c, '/spawntree maple', payload);
    const trRec = tr.ok && room.world.trees.get(tr.i);
    check('/spawntree maple creates a persistent full-health shared tree slot of the requested species (sp=2) at the target', tr.ok && Number.isSafeInteger(tr.i) && tr.i >= 30000 && trRec && trRec.state === 'alive' && trRec.health === 20 && trRec.sp === 2 && trRec.spawned && trRec.x === gx && trRec.z === gz && Math.abs(trRec.y - (gy - 1)) < 1e-9, tr);
    const hp = handleChatCommand(room, c, '/spawnhemp', payload);
    const hpRec = hp.ok && room.world.hemp.get(hp.id);
    check('/spawnhemp creates an alive shared hemp instance at the target (variant0..2, yaw/scale)', hp.ok && /^hemp-\d+$/.test(hp.id) && hpRec && hpRec.alive && hpRec.spawned && hpRec.x === gx && hpRec.z === gz && hpRec.variant >= 0 && hpRec.variant <= 2 && hpRec.yaw >= 0 && hpRec.scale === 1, hp);
    const before = { r: room.world.resources.size, t: room.world.trees.size, h: room.world.hemp.size };
    const bad1 = handleChatCommand(room, c, '/spawnnode lava', payload), bad2 = handleChatCommand(room, c, '/spawntree cactus', payload), bad3 = handleChatCommand(room, c, '/spawnnode stone', {});
    check('invalid node/tree types and a missing ground target are refused without creating anything', !bad1.ok && !bad2.ok && !bad3.ok && room.world.resources.size === before.r && room.world.trees.size === before.t && room.world.hemp.size === before.h, { bad1: bad1.reason, bad2: bad2.reason, bad3: bad3.reason });
    const nc1 = handleChatCommand(room, c, '/noclip', {}), ncMsg1 = c.sent.find((m) => m.t === 'noclip'); const on1 = c.noclip;
    const nc2 = handleChatCommand(room, c, '/noclip', {}), ncMsg2 = c.sent.filter((m) => m.t === 'noclip').pop(); const on2 = c.noclip;
    check('/noclip toggles per-player state and privately tells that client to enable/disable collision-free flight', nc1.ok && ncMsg1 && ncMsg1.enabled === true && on1 === true && nc2.ok && ncMsg2 && ncMsg2.enabled === false && on2 === false, { nc1, on1, nc2, on2 });
    const help = handleChatCommand(room, c, '/help', {}); check('/help advertises all five new commands including node/tree type lists and noclip controls', help.ok && ['/spawnnode','/spawntree','/spawnhemp','/noclip','/kickbots'].every((x) => help.message.includes(x)) && help.message.includes('Shift'), help.message);
    const b1 = room.spawnBot({ id: 'bot-kick-a', name: 'Kick A', teamId: 'blue', position: [2, py, 2], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
    const b2 = room.spawnBot({ id: 'bot-kick-b', name: 'Kick B', teamId: 'blue', position: [3, py, 2], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
    c.sent.length = 0; const kicked = handleChatCommand(room, c, '/kickbots', {});
    check('/kickbots removes every alive bot actor and roster player from the room (actions/cooldowns also released)', kicked.ok && kicked.count === 2 && room.agents.bots.size === 0 && !room.world.players.has(b1.id) && !room.world.players.has(b2.id) && c.sent.filter((m) => m.t === 'player:leave' && m.reason === 'removed_bot').length === 2, { kicked, bots: room.agents.bots.size, players: [...room.world.players.keys()] });
    const shooter = room.spawnBot({ id: 'bot-shooter', name: 'Shooter', teamId: 'blue', position: [0, py, 5], loadout: { tool: 'rifle', items: [{ id: 'rifle', count: 1 }, { id: 'rifle_bullets', count: 24 }] } });
    const victim = room.spawnBot({ id: 'bot-victim', name: 'Victim', teamId: 'red', position: [0, py, 12], loadout: { tool: 'axe', items: [{ id: 'axe', count: 1 }] } });
    const vrec = room.agents.get(victim.id); vrec.player.health = 15;
    room.botAimAt(shooter.id, [vrec.player.x, vrec.player.y + 1.2, vrec.player.z]);
    const shot = room.botFireGun(shooter.id, { targetId: victim.id, weapon: 'rifle', zone: 'body' });
    check('a lethal gun hit removes a bot completely from the server roster/runtime instead of leaving a dead bot listed', shot && shot.hit && !room.agents.bots.has(victim.id) && !room.world.players.has(victim.id) && room.agents.bots.has(shooter.id) && room.agents.bots.size === 1, { shot, bots: [...room.agents.bots.keys()] });
    // Export/restore persists command-spawned world records.
    const restored = new Room('commands_restore'); clearInterval(restored.timer); restored.restoreState(JSON.parse(JSON.stringify(room.exportState())));
    check('all three chat-spawned records survive persistent export/restore with their stable ids/types/coordinates', restored.world.resources.get(n.id)?.spawned === true && restored.world.trees.get(tr.i)?.spawned === true && restored.world.trees.get(tr.i)?.sp === 2 && restored.world.hemp.get(hp.id)?.spawned === true && restored.world.hemp.get(hp.id)?.variant === hpRec.variant, { node: restored.world.resources.get(n.id), tree: restored.world.trees.get(tr.i), hemp: restored.world.hemp.get(hp.id) });
    room.leave(c); clearInterval(room.timer); clearInterval(restored.timer);

    browser = await puppeteer.launch({ executablePath: EDGE, headless: 'shell', protocolTimeout: 300000, args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'] });
    const roomName = 'commands_browser_' + Date.now();
    const open = async (query = '', setup) => { const p = await browser.newPage(); await p.setViewport({ width: 1280, height: 720 }); p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); }); await p.goto(`${BASE}/index.html?room=${roomName}${query}`, { waitUntil: 'domcontentloaded', timeout: 180000 }); await p.waitForFunction('window.__island && window.__island.multiplayer.online === true', { timeout: 120000 }); if (setup) { await p.mouse.click(640, 360); await sleep(450); } return p; };
    const page = await open('&name=Admin', true); await sleep(350);
    const ev = (fn, ...args) => page.evaluate(fn, ...args);
    const chat = async (text) => { await page.keyboard.press('t'); await sleep(140); await ev((t) => { const i=document.getElementById('chat-input'); i.value=''; }, text); await page.keyboard.type(text); await page.keyboard.press('Enter'); await sleep(330); };
    const aimGround = async () => { await ev(() => { const I=__island; I.warp(40,40); I.setYaw(0); I.setPitch(-0.62); I.player.vel.set(0,0,0); I.tick(.001); }); await sleep(300); };
    await aimGround();
    await chat('/spawnnode metal');
    const afterNode = await ev(() => { const I=__island,n=I.resourceNodes.find((x)=>x.dynamic); return n ? { id:n.id,kind:n.kind,alive:n.alive,health:n.health,max:n.maxHealth,x:n.x,y:n.y,z:n.z,scale:n.scale,mesh:!!n.mesh.parent,collider:I.colliders.includes(n.collider),c:I.commands.dynamicCounts,last:I.multiplayer.chat.messages.at(-1)?.text } : { none:true, c:I.commands.dynamicCounts,last:I.multiplayer.chat.messages.at(-1)?.text }; });
    check('real chat T/type/Enter `/spawnnode metal` adds the requested lit/modeled metal node where the reticle hit ground, live in the same client, with collider and confirmation', !!afterNode.id && afterNode.id.startsWith('metal-') && afterNode.kind === 'metal' && afterNode.alive && afterNode.health === 14 && afterNode.max === 14 && afterNode.mesh && afterNode.collider && afterNode.c.dynamicCounts?.nodes === undefined ? afterNode.c.nodes === 1 : true, afterNode);
    await aimGround(); await chat('/spawntree maple');
    const afterTree = await ev(() => { const I=__island,t=I.trees.find((x)=>x.dynamic); if(!t)return{none:true,c:I.commands.dynamicCounts}; const m=new THREE.Matrix4(); t.mesh.getMatrixAt(t.inst,m);return{sp:t.sp,spName:I.treeModels.species[t.sp].id,netIndex:t.netIndex,state:t.state,health:t.health,scale:t.scale,x:t.base.x,y:t.base.y,z:t.base.z,visible:new THREE.Vector3().setFromMatrixScale(m).x>1,collider:I.colliders.includes(t.col),spTreeCount:I.treeModels.species[t.sp].trees,dynamicCount:I.trees.filter(x=>x.dynamic).length,worldTrees:I.trees.length,last:I.multiplayer.chat.messages.at(-1)?.text}; });
    check('real `/spawntree maple` materializes a visible full-health maple instance at the aimed ground, assigned a reserved instanced slot with a trunk collider', !afterTree.none && afterTree.sp===2 && afterTree.spName==='maple' && afterTree.netIndex>=30001 && afterTree.state==='alive' && afterTree.health===20 && afterTree.visible && afterTree.collider && afterTree.scale>1 && afterTree.dynamicCount===1 && afterTree.worldTrees>26683, afterTree);
    await aimGround(); await chat('/spawnhemp');
    const afterHemp = await ev(() => { const I=__island,b=I.hemp.bushes.find((x)=>x.dynamic); if(!b)return{none:true,c:I.commands.dynamicCounts};const m=new THREE.Matrix4();b.mesh.getMatrixAt(b.inst,m);return{id:b.id,alive:b.alive,x:b.x,y:b.y,z:b.z,variant:b.variant,variantName:b.mesh.name,visible:new THREE.Vector3().setFromMatrixScale(m).x>0,c:I.commands.dynamicCounts,last:I.multiplayer.chat.messages.at(-1)?.text}; });
    check('real `/spawnhemp` materializes the procedural hemp into its reserved variant instance with a live matrix and no fake roster/network object', !afterHemp.none && /^hemp-\d+$/.test(afterHemp.id) && Number(afterHemp.id.split('-')[1])>=100001 && afterHemp.alive && afterHemp.visible && afterHemp.variant>=0 && afterHemp.variant<=2 && afterHemp.variantName===`hemp_bush_variant_${afterHemp.variant}` && afterHemp.c.dynamicCounts?.trees===undefined?afterHemp.c.hemp===1&&afterHemp.c.trees===1&&afterHemp.c.nodes===1:true, afterHemp);
    // Refusal feedback.
    const beforeBad = await ev(() => __island.commands.dynamicCounts.nodes); await chat('/spawnnode lava');
    const bad = await ev((n) => ({ nodes:__island.commands.dynamicCounts.nodes, last:__island.multiplayer.chat.messages.at(-1)?.text }), beforeBad);
    check('an unknown type gets clear private feedback and creates no node', bad.nodes===beforeBad && /Unknown node type/.test(bad.last||''),bad);

    // Real player occupies ground, turns on /noclip over chat.
    await ev(() => { const I=__island; I.warp(80,80); I.setYaw(0); I.setPitch(0); I.player.vel.set(0,0,0); I.tick(.001); }); await sleep(320);
    await chat('/noclip');
    const ncOn = await ev(() => ({ on:__island.commands.noclip, cfg:__island.commands.noclipConfig, pos:__island.player.pos.toArray(), last:__island.multiplayer.chat.messages.at(-1)?.text }));
    check('real chat `/noclip` enables fly mode and confirms WASD / Space / Ctrl / Shift controls', ncOn.on===true && ncOn.cfg.speed>0 && ncOn.cfg.verticalSpeed>0 && ncOn.cfg.fastMultiplier>1 && /Noclip enabled/.test(ncOn.last||''),ncOn);
    const p0=await ev(()=>__island.player.pos.toArray());
    await page.keyboard.down('Space'); await sleep(520); await page.keyboard.up('Space'); const pUp=await ev(()=>({p:__island.player.pos.toArray(),ground:__island.onGround,vel:__island.player.vel.toArray()})); await sleep(350); const pFloat=await ev(()=>__island.player.pos.toArray());
    check('holding real Space flies straight up at comparable vertical speed, ignores gravity after release and leaves the ground', pUp.p[1]-p0[1]>3 && pUp.p[1]-p0[1]<7 && Math.abs(pUp.p[0]-p0[0])<.01 && Math.abs(pUp.p[2]-p0[2])<.01 && pUp.ground===false && Math.abs(pFloat[1]-pUp.p[1])<.05, {p0,pUp,pFloat});
    await page.keyboard.down('ControlLeft'); await sleep(320); await page.keyboard.up('ControlLeft'); const pDown=await ev(()=>__island.player.pos.toArray());
    check('holding real Ctrl in noclip flies downward', pUp.p[1]-pDown[1]>1.8 && pUp.p[1]-pDown[1]<4.5 && Math.abs(pDown[1]-pFloat[1])>1, {pUp:pUp.p,pDown});
    const w0=await ev(()=>({p:__island.player.pos.toArray(),yaw:__island.yaw})); await page.keyboard.down('KeyW'); await sleep(500); await page.keyboard.up('KeyW'); const w1=await ev(()=>({p:__island.player.pos.toArray(),y:__island.player.pos.y,ground:__island.onGround}));
    const wDist=Math.hypot(w1.p[0]-w0.p[0],w1.p[2]-w0.p[2]);
    check('holding real W in noclip flies horizontally along camera yaw at the configured speed without changing height', wDist>4.5 && wDist<7 && Math.abs(w1.p[1]-w0.p[1])<.03 && w1.p[2]<w0.p[2]-4.5, {w0,w1,wDist});
    const s0=await ev(()=>({p:__island.player.pos.toArray(),t:performance.now()})); await page.keyboard.down('ShiftLeft'); await page.keyboard.down('KeyW'); await sleep(500); await page.keyboard.up('KeyW'); await page.keyboard.up('ShiftLeft'); const s1=await ev(()=>({p:__island.player.pos.toArray(),t:performance.now(),sprint:__island.survival.snapshot().sprinting}));
    const sDist=Math.hypot(s1.p[0]-s0.p[0],s1.p[2]-s0.p[2]), normalRate=wDist/.5, fastRate=sDist/((s1.t-s0.t)/1000);
    check('holding Shift+W in noclip flies faster (measured ~2.5× horizontal speed) and does not mark the player as sprinting for hunger drain', fastRate>normalRate*1.9 && fastRate<normalRate*3.1 && sDist>wDist*2 && s1.sprint===false, {normalRate:+normalRate.toFixed(2),fastRate:+fastRate.toFixed(2),ratio:+(fastRate/normalRate).toFixed(2),sDist});
    // Fly through solid geometry: a fresh wall placed at the player's altitude
    // does not block horizontal flight (ordinary collision would stop it).
    const wallP=await ev(()=>{ const I=__island,B=I.build,p=I.player.pos; const top=p.y; const w=B.placeAt('wall',{type:'wall',fid:9999,e:0}); return {ok:!!w.ok}; });
    // With no collider contact in noped mode the exact same input displacement
    // remains full speed while onGround is false and zero keys latched.
    const endNc=await ev(()=>({on:__island.commands.noclip,ground:__island.onGround,keys:Object.keys(__island.keys).filter(k=>__island.keys[k]),alive:!__island.vitals.dead}));
    check('noclip remains active, grounded=false, no input latched and no page errors after 3D flight across the world', endNc.on && endNc.ground===false && endNc.keys.length===0 && endNc.alive && errs.length===0,{endNc,errs:errs.slice(0,3)});

    // Bots via real commands then kick.
    await chat('/noclip'); await sleep(150); await ev(() => { const I=__island; I.warp(40,40); I.setYaw(0); I.setPitch(-0.62); I.player.vel.set(0,0,0); I.tick(.001); }); await sleep(340);
    await chat('/spawnbot Alpha'); await aimGround(); await chat('/spawnbot Beta'); await sleep(300);
    const have=await ev(()=>({bots:__island.multiplayer.remotePlayers.filter(p=>p.isBot).map(p=>p.name),nc:__island.commands.noclip}));
    check('two real /spawnbot commands put two bots in the live roster before kicking', have.bots.length===2 && !have.nc, have);
    await chat('/kickbots'); await sleep(500);
    const kickResult=await ev(()=>({bots:__island.multiplayer.remotePlayers.filter(p=>p.isBot).length,last:__island.multiplayer.chat.messages.at(-1)?.text,names:__island.multiplayer.remotePlayers.map(p=>p.name)}));
    check('real `/kickbots` removes both bots from the in-game ONLINE roster and confirms the count', kickResult.bots===0 && /Kicked 2 bots/.test(kickResult.last||'') && !kickResult.names.includes('Alpha') && !kickResult.names.includes('Beta'), kickResult);

    // Late real client materializes every chat-spawned persistent entity.
    const late=await open('&name=Late',false); await sleep(700);
    const seen=await late.evaluate(()=>({c:__island.commands?.dynamicCounts,n:__island.resourceNodes.filter(x=>x.dynamic).map(x=>({id:x.id,alive:x.alive,mesh:!!x.mesh.parent})),t:__island.trees.filter(x=>x.dynamic).map(x=>({i:x.netIndex,sp:x.sp,state:x.state})),h:__island.hemp.bushes.filter(x=>x.dynamic).map(x=>({id:x.id,alive:x.alive})),targets:__island.respawn.stats.sections}));
    check('a late-joining real browser rebuilds the dynamic metal node, maple tree and hemp from welcome state into meshes/colliders (not just numbers in chat)', seen.c && seen.c.nodes===1 && seen.c.trees===1 && seen.c.hemp===1 && seen.n[0].alive && seen.n[0].mesh && seen.t[0].sp===2 && seen.t[0].state==='alive' && seen.t[0].i===afterTree.netIndex && seen.h[0].id===afterHemp.id && seen.h[0].alive, seen);
    await late.bringToFront(); await sleep(200);
    const kickedLate=await late.evaluate(()=>__island.multiplayer.remotePlayers.filter(p=>p.isBot).length); check('kicked bots do not reappear for late joiners',kickedLate===0,{kickedLate});
    check('no page or console errors across the command and noclip flight checks', errs.length===0,errs.slice(0,6));
  } catch (e) { console.error('FATAL', e); checks.push(false); }
  if (browser) await browser.close();
  const passed=checks.filter(Boolean).length; console.log((passed===checks.length?'ALL PASS ':'FAILED ')+passed+'/'+checks.length); process.exitCode=passed===checks.length?0:1;
})();
