'use strict';
// Dust client stage: Animation loop, game multiplayer room client/state reconciliation, world publication hooks and window.__island debug facade.
// Loaded in manifest order by client/boot.js as a classic script so stages share
// the same global lexical environment. See client/README.md before editing.
// ---------------- Loop ----------------
const clock = new THREE.Clock();

function bowTipNdcNow() {
  if (!vmBowArrow || !vmBowArrow.visible) return null;
  const tip = vmBowArrow.getObjectByName('arrowTip');
  if (!tip) return null;
  const p = tip.getWorldPosition(new THREE.Vector3());
  camera.updateMatrixWorld(true);
  const ndc = p.clone().project(camera);
  return { x: ndc.x, y: ndc.y, z: ndc.z };
}

// ---------------- Multiplayer (WebSocket shared world) ----------------
// The server owns one shared room: world mutations, tree/node health, server-
// side furnace clocks and the day/night clock. Each client is authoritative
// only over its own player state and the short physics life of objects it
// threw or fired; those stream to everyone else and become shared world
// records when they come to rest. Late joiners receive a complete snapshot.
function createGameMultiplayer() {
  const S = {
    id: null, name: '', color: '#4f8fc0', room: 'main', online: false,
    operator: false,
    status: 'connecting', statusLabel: 'Connecting…', everWelcomed: false,
    players: new Map(), peerBuilds: new Map(), peerDeploys: new Map(),
    tasks: new Map(),
    localSeq: 1, stateTimer: 0, hudTimer: 0, hudDirty: true,
    remoteArrows: new Map(), localDropUpdates: 0, lastSendAt: 0, furnaceSeq: 0,
    lastLoadoutKey: '', loadoutTimer: 0,
    navSyncSeq: 0, navBaseColliders: null, navCircleCache: new WeakMap(), navSyncLast: null,
    navSyncTimer: 0, navSyncSig: null, navSyncCount: 0,
    // Slice D.5: stream deterministic scenery around living bots to the server
    // as world truth. This is NOT bot knowledge: bots still have to perceive
    // and remember it through their own 32 m LOS WorldView snapshots.
    sceneryTimer: 0, sceneryLast: new Map(),
    sceneryStats: { syncs: 0, rows: 0, lastAt: 0 },
    // Compact nav catalog cache: rebuilt ONLY when the collider list changed
    // (add/remove hooks set navDirty) or a /walkto explicitly forces a sync.
    // The old code walked every scenery collider, rebuilt arrays and hashed the
    // whole flat list twice a second even when nothing had changed.
    navDirty: true, navCatalogSig: null, navCircles: [], navFlat: [],
    navStats: { calls: 0, rebuilds: 0, skipped: 0, sends: 0, lastMs: 0, lastRebuildMs: 0, maxMs: 0, totalMs: 0, lastTotal: 0, lastSig: null },
  };
  let statusEl = null, countEl = null, playersEl = null, roomEl = null, hudEl = null, workerEl = null, workerListEl = null;

  function safeEl(id) { return typeof document !== 'undefined' ? document.getElementById(id) : null; }

  function setStatus(status, label) {
    S.status = status; S.statusLabel = label || S.statusLabel;
    S.hudDirty = true;
    renderHud();
  }

  function makeRow(name, color, suffix, distance, extra = {}) {
    const row = document.createElement('div');
    row.className = 'mp-player';
    if (extra.bot) { row.dataset.entity = 'bot'; if (extra.teamId) row.dataset.team = extra.teamId; }
    const sw = document.createElement('span'); sw.className = 'mp-swatch'; sw.style.background = color || '#aaa';
    const nm = document.createElement('span'); nm.className = 'mp-name'; nm.textContent = name || 'Player';
    row.appendChild(sw); row.appendChild(nm);
    if (suffix) { const tag = document.createElement('span'); tag.className = 'mp-you' + (extra.bot ? ' mp-bot-tag' : ''); tag.textContent = suffix; row.appendChild(tag); }
    if (Number.isFinite(distance)) {
      const ds = document.createElement('span'); ds.className = 'mp-distance';
      ds.textContent = distance >= 1000 ? (distance / 1000).toFixed(1) + ' km' : Math.round(distance) + ' m';
      row.appendChild(ds);
    }
    return row;
  }

  function renderHud() {
    S.hudDirty = false; S.hudTimer = 0.25;
    if (!hudEl) {
      hudEl = safeEl('multiplayer-hud'); statusEl = safeEl('mp-status-text');
      countEl = safeEl('mp-count'); playersEl = safeEl('mp-players'); roomEl = safeEl('mp-room-label');
    }
    if (!hudEl) return;
    const online = !!S.online && client.online;
    const label = online ? 'Online' : (client.status === 'connecting' ? 'Connecting…' : 'Offline · solo');
    hudEl.dataset.status = online ? 'online' : client.status;
    if (statusEl) statusEl.textContent = label;
    const rosterCount = (S.id ? 1 : 0) + S.players.size;
    if (countEl) countEl.textContent = online ? rosterCount + (rosterCount === 1 ? ' explorer' : ' explorers') : '';
    if (roomEl) {
      roomEl.textContent = online ? 'Shared world · ' + S.room : (client.status === 'online' ? 'Joining…' : 'Start Dust with server.js for multiplayer');
    }
    if (!playersEl) return;
    const rows = [];
    if (S.id) rows.push(makeRow(S.name || 'You', S.color, 'you'));
    for (const r of [...S.players.values()].sort((a, b) => (a.name || '').localeCompare(b.name || ''))) {
      let dist = NaN;
      if (r.hasState && r.display) dist = Math.hypot(r.display.x - pos.x, r.display.z - pos.z);
      rows.push(makeRow(r.name, r.color, r.isBot ? 'BOT' + (r.teamId ? ' · ' + r.teamId : '') : '', dist, { bot: r.isBot, teamId: r.teamId }));
    }
    playersEl.replaceChildren(...rows);
  }

  // Phase 4 worker progress is a live, click-through HUD. worker:task is a
  // transient projection (never durable bot facts); every value is rendered
  // with textContent and only the bar width comes from a clamped number.
  function taskActivity(task) {
    const status = task.status;
    if (status === 'interrupted') return 'Paused — ' + (task.reason || 'interrupted');
    if (status === 'failed') return 'Stalled — ' + (task.reason || 'failed');
    if (status === 'cancelled') return 'Cancelled — ' + (task.reason || 'cancelled');
    if (status === 'done') {
      const r = task.result;
      if (r && r.direction === 'deposit') return 'Stored ' + r.count + ' ' + (r.itemId || 'items') + (task.destinationX != null ? ' in yard chest at ' + Number(task.destinationX).toFixed(1) + ', ' + Number(task.destinationZ).toFixed(1) : '');
      return 'Work complete';
    }
    if (task.stepStatus === 'pending') return 'Preparing next step…';
    if (task.remainingDistance !== null && task.remainingDistance > 0.12) return 'Walking — ' + task.remainingDistance.toFixed(1) + ' m left';
    if (task.stepType === 'equip') return 'Equipping ' + (task.tool || 'tool');
    if (task.stepType === 'gather') return 'Pickaxe mining ' + (task.resourceId || 'ore');
    if (task.stepType === 'withdraw') return 'Collecting ' + (task.itemId || 'materials') + (task.destinationX != null ? ' from chest at ' + Number(task.destinationX).toFixed(1) + ', ' + Number(task.destinationZ).toFixed(1) : '');
    if (task.stepType === 'goto') return 'Arriving at the yard stop';
    if (task.stepType === 'deposit') return 'Depositing ' + (task.itemId || 'items') + (task.destinationX != null ? ' → chest at ' + Number(task.destinationX).toFixed(1) + ', ' + Number(task.destinationZ).toFixed(1) : '');
    if (task.stepType === 'openDoor') return 'Opening ' + (task.doorUid || 'door');
    if (task.stepType === 'plantC4') return 'Planting C4';
    if (task.stepType === 'loadFurnace') return 'Loading ' + task.itemId + ' into furnace';
    if (task.stepType === 'operateFurnace') return task.tool === 'furnace_off' ? 'Switching furnace off' : 'Operating furnace';
    if (task.stepType === 'unloadFurnace') return 'Collecting finished items from furnace';
    if (task.stepType === 'action') return 'Working: ' + (task.actionName || task.stepLabel || 'action');
    return task.stepLabel || 'Working';
  }

  function taskProgress(task) {
    let pct = null, left = '', right = '', tone = task.status;
    if (task.status === 'done') pct = 100;
    else if (task.status === 'running' || task.status === 'interrupted') {
      if (task.stepType === 'gather' && task.total > 0) pct = Math.max(0, Math.min(1, task.current / task.total)) * 100;
      else if (task.stepType === 'goto' && task.stepDistance > 0 && task.remainingDistance !== null) pct = Math.max(0, Math.min(1, 1 - task.remainingDistance / task.stepDistance)) * 100;
      else if (task.stepType === 'deposit' && task.total > 0) pct = 0;
    }
    if (task.stepType === 'gather' && task.status !== 'done') {
      left = (task.current || 0) + ' / ' + task.total + ' hits';
      const gained = task.gained && Object.entries(task.gained).filter(([, n]) => n > 0).map(([id, n]) => '+' + n + ' ' + id).join(' · ');
      if (gained) right = gained;
    } else if (task.stepType === 'deposit' && task.status !== 'done') {
      left = task.total === null ? 'All carried items' : task.total + ' items queued';
    } else if (task.stepType === 'goto' && task.status === 'running') {
      left = 'Step ' + Math.min(task.stepCount, task.stepIndex + 1) + ' of ' + task.stepCount;
    } else if (task.status === 'failed') left = 'Step ' + Math.min(task.stepCount, task.stepIndex + 1) + ' of ' + task.stepCount;
    if (!left) left = task.status === 'done' ? task.stepCount + ' / ' + task.stepCount + ' steps' : (task.stepLabel || (task.stepType || 'worker'));
    if (!right && task.status !== 'failed' && task.stepCount) right = 'Step ' + Math.min(task.stepCount, task.stepIndex + 1) + ' / ' + task.stepCount;
    return { pct, left, right, tone };
  }

  function renderWorkerHud() {
    if (!workerEl) { workerEl = safeEl('worker-hud'); workerListEl = safeEl('worker-hud-list'); }
    if (!workerEl || !workerListEl) return;
    if (hudEl && hudEl.style.display !== 'none' && hudEl.getBoundingClientRect) workerEl.style.top = Math.round(hudEl.getBoundingClientRect().bottom + 9) + 'px';
    const all = [...S.tasks.values()].sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0) || String(a.botId).localeCompare(String(b.botId)));
    workerEl.style.display = all.length ? 'block' : 'none';
    workerEl.dataset.count = String(all.length);
    const rows = [];
    for (const task of all) {
      const r = S.players.get(task.botId);
      const card = document.createElement('div'); card.className = 'worker-card'; card.dataset.bot = task.botId; card.dataset.status = task.status;
      const head = document.createElement('div'); head.className = 'worker-head';
      const swap = document.createElement('span'); swap.className = 'worker-swatch'; swap.style.background = r && r.color || '#8fd5ff';
      const nm = document.createElement('span'); nm.className = 'worker-name'; nm.textContent = r && r.name || task.botId;
      const st = document.createElement('span'); st.className = 'worker-status'; st.textContent = task.status === 'running' ? 'WORKING' : task.status.toUpperCase();
      head.append(swap, nm, st);
      const act = document.createElement('div'); act.className = 'worker-activity'; act.textContent = taskActivity(task);
      const bar = document.createElement('div'); bar.className = 'worker-bar' + (taskProgress(task).pct === null ? ' indeterminate' : '');
      const fill = document.createElement('div'); fill.className = 'worker-fill'; fill.style.width = (taskProgress(task).pct === null ? 32 : taskProgress(task).pct).toFixed(1) + '%'; bar.appendChild(fill);
      const meta = document.createElement('div'); meta.className = 'worker-meta';
      const p = taskProgress(task);
      const l = document.createElement('span'); l.textContent = p.left;
      const rr = document.createElement('span'); rr.textContent = p.right;
      meta.append(l, rr);
      card.append(head, act, bar, meta);
      rows.push(card);
    }
    workerListEl.replaceChildren(...rows);
  }

  function resetWorkerTasks(tasks) {
    S.tasks.clear();
    for (const t of Array.isArray(tasks) ? tasks : []) if (t && typeof t.botId === 'string' && t.botId) S.tasks.set(t.botId, JSON.parse(JSON.stringify(t)));
    renderWorkerHud();
  }

  function applyWorkerTask(task) {
    if (!task || typeof task.botId !== 'string' || !task.botId || typeof task.status !== 'string') return;
    S.tasks.set(task.botId, JSON.parse(JSON.stringify(task)));
    renderWorkerHud();
  }

  function clearRemotePlayers() {
    for (const r of S.players.values()) if (r.avatar) r.avatar.dispose();
    S.players.clear();
    S.hudDirty = true;
  }

  function netVital(value, fallback) {
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : fallback;
  }

  function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  function addRosterPlayer(p) {
    if (!p || !p.id || p.id === S.id) return null;
    let r = S.players.get(p.id);
    if (!r) {
      const color = p.color || '#4f8fc0';
      // Live-game world players are BlockyPlayer actors (player-models.js).
      // The Operator rig remains internal to first-person item tooling and is
      // not the model rendered for other players.
      const avatar = new BlockyPlayer({ id: p.id, name: p.name || 'Wanderer', color, seed: hashStr(p.id) });
      avatar.root.visible = false;
      scene.add(avatar.root);
      const h = netVital(p.health, 100);
      r = { id: p.id, name: p.name || 'Wanderer', color, avatar, target: null, display: null, hasState: false, lastStateAt: 0,
        isBot: p.isBot === true, botId: typeof p.botId === 'string' ? p.botId : null, teamId: typeof p.teamId === 'string' ? p.teamId : null,
        health: h, hunger: netVital(p.hunger, 100), water: netVital(p.water, 100), alive: p.alive !== false && h > 0,
        diedAt: Number.isFinite(Number(p.diedAt)) ? Number(p.diedAt) : null, corpseSpawned: false };
      S.players.set(p.id, r);
    } else {
      if (p.name && p.name !== r.name) { r.name = p.name; r.avatar.setName(p.name); }
      if (p.color && p.color !== r.color) { r.color = p.color; r.avatar.root.userData.playerColor = p.color; }
      if (p.isBot === true) r.isBot = true;
      if (typeof p.teamId === 'string') r.teamId = p.teamId;
    }
    S.hudDirty = true;
    renderHud();
    return r;
  }

  function removeRosterPlayer(id) {
    const r = S.players.get(id);
    if (!r) return;
    if (r.avatar) r.avatar.dispose();
    S.players.delete(id);
    S.tasks.delete(id);
    S.hudDirty = true;
    renderHud();
    renderWorkerHud();
  }

  function cloneViewState(s) {
    return {
      x: s.x, y: s.y, z: s.z, yaw: s.yaw, headYaw: s.headYaw, pitch: s.pitch,
      moving: !!s.moving, sprinting: !!s.sprinting, onGround: s.onGround !== false, speed: Number(s.speed) || 0,
      tool: s.tool || '', swing: s.swing ? { tool: s.swing.tool, t: s.swing.t } : null,
      torchLit: s.torchLit === true,
      bow: s.bow ? { drawing: !!s.bow.drawing, ready: !!s.bow.ready, drawT: Number(s.bow.drawT) || 0 } : null,
      vx: Number(s.vx) || 0, vz: Number(s.vz) || 0,
      crouching: !!s.crouching, crouchBlend: Number(s.crouchBlend) || 0,
      anim: s.anim && typeof s.anim.action === 'string' ? { action: s.anim.action, t: Number(s.anim.t) || 0, weight: Number(s.anim.weight ?? 1) } : null,
      equipment: sanitizeEquipment(s.equipment || {}),
      health: s.health, hunger: s.hunger, water: s.water, alive: s.alive !== false,
      diedAt: Number.isFinite(Number(s.diedAt)) ? Number(s.diedAt) : null,
    };
  }

  function applyRemotePlayerState(s) {
    if (!s || !s.id || s.id === S.id) return;
    let r = S.players.get(s.id);
    if (!r) r = addRosterPlayer(s);
    if (!r) return;
    if (s.name && s.name !== r.name) { r.name = s.name; r.avatar.setName(s.name); S.hudDirty = true; }
    if (s.color && s.color !== r.color) { r.color = s.color; r.avatar.root.userData.playerColor = s.color; }
    if (s.isBot === true) r.isBot = true;
    if (typeof s.teamId === 'string') r.teamId = s.teamId;
    if (!s.ready) return;
    const t = cloneViewState(s);
    const wasAlive = r.alive;
    r.health = netVital(t.health, r.health);
    r.hunger = netVital(t.hunger, r.hunger); r.water = netVital(t.water, r.water); r.alive = t.alive !== false && r.health > 0;
    r.diedAt = t.diedAt;
    if (!r.hasState || !r.display) {
      r.display = cloneViewState(s); r.hasState = true; r.avatar.root.visible = true;
    } else if (Math.hypot(t.x - r.display.x, t.z - r.display.z) > 30 || Math.abs(t.y - r.display.y) > 20) {
      // A teleport/warp should arrive promptly rather than sliding for seconds.
      r.display = cloneViewState(s);
    }
    r.target = t;
    if ((t.tool === 'rifle' || t.tool === 'uzi') && !GUN_AUDIO.buffers[t.tool]) GUN_AUDIO.preload();
    r.lastStateAt = performance.now();
    if (r.alive) {
      r.corpseSpawned = false;
      r.avatar.root.visible = true;
    } else {
      // The first dead update hides the standing avatar and freezes its last
      // animated pose into individual ragdoll pieces. Later dead state packets
      // and respawn both leave those already-flying pieces alone.
      if (!r.corpseSpawned) {
        r.avatar.update(0, r.display || r.target || {});
        spawnCorpseFromAvatar(r.avatar, r.id, r.name);
        r.corpseSpawned = true;
      }
      r.avatar.root.visible = false;
    }
  }

  function updateRemotePlayers(dt) {
    const ease = 1 - Math.exp(-dt * 19);
    for (const r of S.players.values()) {
      if (!r.hasState || !r.target || !r.display) continue;
      const d = r.display, t = r.target;
      d.x += (t.x - d.x) * ease; d.y += (t.y - d.y) * ease; d.z += (t.z - d.z) * ease;
      d.yaw += wrapPi(t.yaw - d.yaw) * ease;
      d.headYaw += wrapPi(t.headYaw - d.headYaw) * ease;
      d.pitch += (t.pitch - d.pitch) * ease;
      d.moving = t.moving; d.sprinting = t.sprinting; d.onGround = t.onGround; d.speed = t.speed;
      d.tool = t.tool; d.swing = t.swing; d.bow = t.bow;
      d.torchLit = t.torchLit === true;
      d.vx = t.vx; d.vz = t.vz; d.crouching = t.crouching; d.crouchBlend = t.crouchBlend; d.anim = t.anim;
      d.equipment = t.equipment || {};
      if (r.avatar.isOperatorAvatar) updateOperatorRemoteAvatar(r.avatar, dt, d, t.equipment || {});
      else r.avatar.update(dt, d);
    }
  }

  // ---- UID and serialization helpers -----------------------------------
  function ownUid(prefix, n) { return (S.id || 'local') + ':' + prefix + n; }
  function cleanDescriptor(piece) {
    const d = JSON.parse(JSON.stringify(piece.d));
    d.type = piece.type; d.id = piece.id;
    return d;
  }

  function serializeDrop(rec) {
    return {
      uid: rec.netUid, owner: S.id, id: rec.id, count: rec.count,
      pos: rec.mesh.position.toArray(), quat: rec.mesh.quaternion.toArray(),
      sleeping: !!rec.sleeping, stuck: !!rec.stuck, arrow: !!rec.arrow,
      ...(rec.stuckTo ? { stuckTo: rec.stuckTo, embedPos: rec.embedPos, embedQuat: rec.embedQuat } : {}),
      ...(rec.supportPoint ? { supportPoint: rec.supportPoint, supportKind: rec.supportKind } : {}),
      ...(rec.detached ? { detached: true } : {}),
      // Only a live C4 thrown from the hand may ever be armed. A stack dragged
      // out of inventory is serialized as a plain inert drop (flag absent).
      ...(rec.c4Live === true ? { c4Live: true } : {}),
    };
  }

  function cloneStack(s) {
    return s && s.id && Number(s.count) > 0 ? { id: s.id, count: Math.max(0, Number(s.count) || 0) } : null;
  }

  function furnaceStateOf(rec) {
    return {
      on: !!rec.on, fuel: { id: 'wood', count: Number(rec.fuel.count) || 0 },
      ore: [cloneStack(rec.ore[0]), cloneStack(rec.ore[1])],
      output: [cloneStack(rec.output[0]), cloneStack(rec.output[1]), cloneStack(rec.output[2])],
      burnedWood: Number(rec.burnedWood) || 0, burnTime: Number(rec.burnTime) || 0,
      charcoalProgress: Number(rec.charcoalProgress) || 0,
      smeltProgress: {
        metal_ore: Number(rec.smeltProgress.metal_ore) || 0,
        sulfur_ore: Number(rec.smeltProgress.sulfur_ore) || 0,
        high_quality_metal_ore: Number(rec.smeltProgress.high_quality_metal_ore) || 0,
      },
      produced: {
        metal: Number(rec.produced.metal) || 0, high_quality_metal: Number(rec.produced.high_quality_metal) || 0,
        sulfur: Number(rec.produced.sulfur) || 0, charcoal: Number(rec.produced.charcoal) || 0,
      },
      blocked: !!rec.blocked, stopReason: rec.stopReason || null,
    };
  }

  function applyFurnaceState(rec, raw) {
    if (!rec || rec.type !== 'furnace' || !raw) return;
    rec.on = !!raw.on;
    rec.fuel = { id: 'wood', count: Math.max(0, Number(raw.fuel && raw.fuel.count) || 0) };
    rec.ore = [cloneStack(raw.ore && raw.ore[0]), cloneStack(raw.ore && raw.ore[1])];
    rec.output = [cloneStack(raw.output && raw.output[0]), cloneStack(raw.output && raw.output[1]), cloneStack(raw.output && raw.output[2])];
    rec.burnedWood = Number(raw.burnedWood) || 0; rec.burnTime = Number(raw.burnTime) || 0;
    rec.charcoalProgress = Number(raw.charcoalProgress) || 0;
    rec.smeltProgress = {
      metal_ore: Number(raw.smeltProgress && raw.smeltProgress.metal_ore) || 0,
      sulfur_ore: Number(raw.smeltProgress && raw.smeltProgress.sulfur_ore) || 0,
      high_quality_metal_ore: Number(raw.smeltProgress && raw.smeltProgress.high_quality_metal_ore) || 0,
    };
    const p = raw.produced || {};
    rec.produced = { metal: Number(p.metal) || 0, high_quality_metal: Number(p.high_quality_metal) || 0,
      sulfur: Number(p.sulfur) || 0, charcoal: Number(p.charcoal) || 0 };
    rec.blocked = !!raw.blocked; rec.stopReason = raw.stopReason || null;
    updateFurnaceFire(rec.model.parts, rec.on && rec.fuel.count > 0, 0);
    if (furnaceOpenRec === rec) renderFurnaceUI();
  }

  function applyDoorOpen(door, open, instant) {
    open = !!open;
    if (instant) {
      door.open = open; door.openT = open ? 1 : 0;
      door.angle = -DOOR_OPEN_ANGLE * door.openT; door.pivot.rotation.y = door.angle;
      if (open) removeDoorCollider(door); else addDoorCollider(door);
    } else if (!!door.open !== open) {
      door.open = open;
      if (open) removeDoorCollider(door);
      else if (door.openT === 0) addDoorCollider(door);
    }
  }

  function findDeployByNet(uid) { return DEPLOY.placed.find((q) => q.netUid === uid) || null; }

  // ---- Snapshot reset and application ----------------------------------
  function resetDroppedAndArrows() {
    for (const rec of dropped) { if (rec.mesh.parent) rec.mesh.parent.remove(rec.mesh); else scene.remove(rec.mesh); }
    dropped.length = 0; target = null;
    for (const a of flyingArrows) scene.remove(a.mesh);
    flyingArrows.length = 0;
    clearRemoteArrows();
  }

  function resetTreesBaseline() {
    const up = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), m = new THREE.Matrix4();
    for (const t of trees) {
      if (t.respawnOriginal) { if (colliders.includes(t.col)) removeCollider(t.col); t.matrix0.copy(t.respawnOriginal.matrix0); t.base.copy(t.respawnOriginal.base); t.pivot.copy(t.respawnOriginal.pivot); t.scale = t.respawnOriginal.scale; t.matrix.copy(t.matrix0); t.col.x = t.base.x; t.col.z = t.base.z; t.col.topY = t.base.y + 12 * t.scale; addCollider(t.col); }
      if (t.decals) for (const d of t.decals) scene.remove(d.mesh);
      t.decals = []; t.health = CHOP_HITS; t.state = 'alive'; t.fall = null; t.col.r = 0.3 * t.scale;
      if (t.mesh) {
        t.mesh.setMatrixAt(t.inst, t.matrix0); t.canopyMesh.setMatrixAt(t.inst, t.matrix0);
        t.matrix.copy(t.matrix0);
      }
      if (t.bbMesh) {
        t.matrix0.decompose(p, up, s); up.identity(); m.compose(p, up, s); t.bbMesh.setMatrixAt(t.bbInst === undefined ? t.inst : t.bbInst, m);
      }
    }
    for (const sp of SPECIES) {
      if (sp.trunkMesh) sp.trunkMesh.instanceMatrix.needsUpdate = true;
      if (sp.canopyMesh) sp.canopyMesh.instanceMatrix.needsUpdate = true;
      if (sp.bbMesh) sp.bbMesh.instanceMatrix.needsUpdate = true;
    }
    fallingTrees.length = 0;
    if (lowEndForest.enabled) markLowEndSceneDirty();
  }

  function resetLogsBaseline() {
    for (const c of logColliders) {
      if (!c || c.tag !== 'log') continue;
      for (const m of c.decals) scene.remove(m);
      c.decals = []; c.health = LOG_HITS; c.alive = true; c.gone = false;
      if (logMesh) logMesh.setMatrixAt(c.idx, c.m);
    }
    if (logMesh) logMesh.instanceMatrix.needsUpdate = true;
    fallingLogs.length = 0;
  }

  function resetResourcesBaseline() {
    for (const n of resourceNodes) {
      if (n.respawnOriginal) {
        const o = n.respawnOriginal;
        respawnApplyNode({ id: n.id, x: o.x, y: o.y, z: o.z, scale: o.scale });
        n.mesh.rotation.y = o.rotationY;
      }
      n.health = RESOURCE_NODE_HITS; n.hitsTaken = 0; n.alive = true; n.collected = {};
      if (!n.mesh.parent) scene.add(n.mesh);
      if (n.collider && !colliders.includes(n.collider)) addCollider(n.collider);
    }
  }

  function resetHempBaseline() {
    for (const b of hempBushes) {
      if (b.respawnOriginal) { const o = b.respawnOriginal; b.x = o.x; b.y = o.y; b.z = o.z; b.scale = o.scale; b.yaw = o.yaw; b.radius = 0.5 * b.scale; b.height = 1.75 * b.scale; }
      b.alive = true;
      delete b.pickedBy;
      setHempBushMatrix(b);
    }
  }

  function resetDynamicWorld() {
    withRemoteApply(() => {
      clearCommandSpawnedWorld();
      clearBuildingShards();
      while (BUILD.pieces.length) removePiece(BUILD.pieces[BUILD.pieces.length - 1], { debris: false, stability: false });
      while (DEPLOY.placed.length) removeDeployable(DEPLOY.placed[DEPLOY.placed.length - 1]);
      resetDroppedAndArrows();
      clearBackpacks();
      clearCorpses();
      resetTreesBaseline();
      resetLogsBaseline();
      resetResourcesBaseline();
      resetHempBaseline();
      resetBerryBaseline();
      if (drag) { endDragVisuals(); drag = null; }
    });
    BUILD.nextId = 1; DEPLOY.nextId = 1; S.localSeq = 1;
    BUILD.ghostKey = ''; DEPLOY.preview = null; target = null;
  }

  function finishTreeGone(tree) {
    if (!tree || tree.state === 'gone') return;
    for (const d of tree.decals) scene.remove(d.mesh);
    tree.decals.length = 0;
    if (tree.mesh) {
      tree.mesh.setMatrixAt(tree.inst, _zeroM); tree.canopyMesh.setMatrixAt(tree.inst, _zeroM);
      tree.mesh.instanceMatrix.needsUpdate = true; tree.canopyMesh.instanceMatrix.needsUpdate = true;
    }
    if (tree.bbMesh) { tree.bbMesh.setMatrixAt(tree.bbInst === undefined ? tree.inst : tree.bbInst, _zeroM); tree.bbMesh.instanceMatrix.needsUpdate = true; }
    tree.matrix.makeScale(0, 0, 0); tree.state = 'gone'; tree.health = 0; tree.col.r = 0;
    if (!Number.isFinite(tree.deadAt)) tree.deadAt = performance.now();
    tree.goneAt = tree.goneAt || performance.now();
    const fi = fallingTrees.indexOf(tree); if (fi >= 0) fallingTrees.splice(fi, 1);
  }

  function finishLogGone(c) {
    if (!c) return;
    if (logMesh) { logMesh.setMatrixAt(c.idx, _zeroM); logMesh.instanceMatrix.needsUpdate = true; }
    for (const m of c.decals) scene.remove(m);
    c.decals.length = 0; c.alive = false; c.gone = true; c.health = 0;
    for (let k = fallingLogs.length - 1; k >= 0; k--) if (fallingLogs[k].c === c) fallingLogs.splice(k, 1);
  }

  // All already-applied peer builds whose owner-local nid equals nid. Crew
  // mates each have their own nid sequence, so several pieces can match.
  function peerBuildCandidates(nid) {
    const out = [], seen = new Set();
    for (const map of S.peerBuilds.values()) {
      if (!map || !map.has(nid)) continue;
      const localId = map.get(nid);
      if (seen.has(localId)) continue;
      seen.add(localId);
      const p = BUILD.pieces.find((q) => q.id === localId);
      if (p) out.push(p);
    }
    return out;
  }
  function polyPointDistance(poly, x, z) {
    if (!Array.isArray(poly) || poly.length < 3) return Infinity;
    if (pointInPoly([x, z], poly)) return 0;
    const q = closestOnPoly(poly, x, z);
    return Math.hypot(x - q[0], z - q[1]);
  }
  // Slice D.5 cross-crew descriptors: a wall/floor/stairs built by one member on
  // a host owned by another references the HOST OWNER'S nid. Owner-local
  // remapping alone can point at a same-numbered piece from the wrong crew
  // member (or leave a raw number that matches an unrelated local id). Pick the
  // referenced build by real geometry (level + containing footprint/edge),
  // falling back to the actor's own namespace for legacy single-owner pieces.
  function resolveRemoteBuildRef(nid, child, field, ownerMap) {
    const cands = peerBuildCandidates(nid);
    if (!cands.length) return null;
    if (cands.length === 1) return cands[0].id;
    const d = child || {};
    // Wall family includes the half-height Half Wall (id half_wall): resolve
    // its foundation/floor/wall hosts with the same real-geometry scoring as
    // the full wall pieces, and allow a floor slab anchored on a half wall top.
    const isWallType = (t) => /^wall/.test(t) || t === 'half_wall';
    const isWall = isWallType(child.type);
    const isFloor = child.type === 'floor_sq' || child.type === 'floor_tri';
    const isStairs = /stairs$/.test(child.type);
    const floorBase = ['foundation_sq', 'foundation_tri', 'floor_sq', 'floor_tri'];
    const score = (p) => {
      const pd = p.d || {};
      if (field === 'snapFloor') {
        if (!isWallType(p.type) || !isFloor) return null;
        if (Math.abs((Number(pd.top) || 0) - (Number(d.top) || 0)) > 0.2) return null;
        const mx = Number(pd.mid ? pd.mid[0] : pd.cx), mz = Number(pd.mid ? pd.mid[1] : pd.cz);
        return Math.hypot(mx - Number(d.cx != null ? d.cx : d.x), mz - Number(d.cz != null ? d.cz : d.z));
      }
      if (isWall) {
        if (!floorBase.includes(p.type)) return null;
        if (Math.abs((Number(pd.top) || 0) - (Number(d.base) || 0)) > 0.2) return null;
        const mx = Number(d.mid ? d.mid[0] : d.cx), mz = Number(d.mid ? d.mid[1] : d.cz);
        return polyPointDistance(pd.poly, mx, mz);
      }
      if (isFloor) {
        if (!floorBase.includes(p.type)) return null;
        if (Math.abs((Number(pd.top) || 0) - ((Number(d.top) || 0) - WALL_H)) > 0.25) return null;
        const bx = Number(d.cx != null ? d.cx : d.x), bz = Number(d.cz != null ? d.cz : d.z);
        if (polyPointDistance(pd.poly, bx, bz) <= 0.5) return 0;
        if (Array.isArray(d.poly) && Array.isArray(pd.poly) && polysOverlap(d.poly, pd.poly)) return 0.05;
        return null;
      }
      if (isStairs) {
        if (!floorBase.includes(p.type)) return null;
        if (Math.abs((Number(pd.top) || 0) - (Number(d.base) || 0)) > 0.2) return null;
        const bx = Number(d.cx != null ? d.cx : d.x), bz = Number(d.cz != null ? d.cz : d.z);
        return polyPointDistance(pd.poly, bx, bz);
      }
      return null;
    };
    let best = null, bd = Infinity;
    for (const p of cands) { const s = score(p); if (s == null || !Number.isFinite(s)) continue; if (s < bd) { bd = s; best = p; } }
    if (best && bd <= 4.5) return best.id;
    if (ownerMap && ownerMap.has(nid)) return ownerMap.get(nid);
    return cands[0].id;
  }

  function applyRemoteBuildAdd(msg, allowOwn) {
    if (!msg || !msg.uid || (msg.owner === S.id && !allowOwn)) return;
    if (BUILD.pieces.some((p) => p.netUid === msg.uid)) return;
    if (!msg.d || typeof msg.d !== 'object') return;
    let peer = S.peerBuilds.get(msg.owner);
    if (!peer) { peer = new Map(); S.peerBuilds.set(msg.owner, peer); }
    const d = JSON.parse(JSON.stringify(msg.d));
    const localId = BUILD.nextId++;
    peer.set(msg.nid, localId);
    d.id = localId; d.type = msg.type || d.type;
    // Missing tier on old saves/snapshots defaults to Wood.
    d.tier = normalizeTier(msg.tier != null ? msg.tier : d.tier);
    const remapRef = (v, field) => {
      if (v == null) return v;
      const resolved = resolveRemoteBuildRef(v, d, field, peer);
      return resolved != null ? resolved : v;
    };
    if (d.fid != null) d.fid = remapRef(d.fid, 'fid');
    if (d.sup != null) d.sup = remapRef(d.sup, 'sup');
    if (d.snapFloor != null) d.snapFloor = remapRef(d.snapFloor, 'snapFloor');
    const piece = {
      type: d.type, id: localId, tier: d.tier, fid: d.fid, yaw: d.yaw, e: d.e, poly: d.poly,
      minY: d.minY, maxY: d.maxY, d, group: new THREE.Group(), meshes: [], colliders: [], floors: [],
    };
    if (d.x != null) { piece.x = d.x; piece.z = d.z; }
    withRemoteApply(() => buildPieceInto(d, piece.group, piece.colliders, piece.floors, false));
    attachBuildVisualMeta(piece);
    for (const c of piece.colliders) c.buildPieceRef = piece;
    buildGroup.add(piece.group);
    BUILD.pieces.push(piece);
    if ((d.type === 'foundation_sq' || d.type === 'foundation_tri') && BUILD.level === null) BUILD.level = d.top;
    piece.netUid = msg.uid; piece.netNid = msg.nid; piece.netOwner = msg.owner;
    // Observer keeps displayed stability numbers in sync. The originating
    // client already enforced collapse before/at placement; a remote welcome
    // snapshot may arrive in arbitrary member order, so never destroy here.
    recalculateBuildingStability({ breakUnstable: false });
  }

  // Authoritative in-place tier change (build:tier). Only the visual children
  // of this SAME group are swapped; colliders, floor regions, uid, links,
  // doors and stability are untouched. No gibs/shards are spawned.
  let lastBuildTierEvent = null;
  function applyRemoteBuildTier(msg) {
    if (!msg || !msg.uid || !isStructuralTier(msg.tier)) return false;
    const p = BUILD.pieces.find((q) => q.netUid === msg.uid);
    if (!p) return false;
    if (normalizeTier(p.tier) === msg.tier) return true;
    withRemoteApply(() => rebuildPieceTierVisual(p, msg.tier));
    lastBuildTierEvent = { uid: msg.uid, tier: msg.tier, by: msg.by || null, at: performance.now(), pieceId: p.id };
    S.hudDirty = true;
    return true;
  }

  function applyRemoteBuildRemove(uid) {
    const p = BUILD.pieces.find((q) => q.netUid === uid);
    if (!p) return;
    withRemoteApply(() => removePiece(p));
  }

  // Resolve the client-local host build for a remote deployable. A deployable
  // can be placed by one bot on a host owned by another crew mate, so owner-
  // local nids are not enough: a crew can have several builds with the same
  // nid (one per owner). First collect every build with this nid across all
  // peer namespaces, then choose the one that actually holds the deployable
  // (wall midpoint for doors; containing foundation/floor at the same level for
  // furniture and bags). This keeps single-builder placement unchanged while
  // rendering cross-crew pieces.
  function resolveRemoteHostId(data, type, owner) {
    const nid = data && data.hostNid != null ? data.hostNid : null;
    if (nid == null) return null;
    const cands = peerBuildCandidates(nid);
    if (!cands.length) return null;
    const bx = Number(data.x), bz = Number(data.z), base = Number(data.base);
    if (isDoorType(type)) {
      let best = null, bestD = Infinity;
      for (const p of cands) {
        if (p.type !== 'wall_doorway' || !p.d) continue;
        const mx = Number(p.d.mid ? p.d.mid[0] : p.d.cx), mz = Number(p.d.mid ? p.d.mid[1] : p.d.cz);
        const dd = Math.hypot(mx - bx, mz - bz);
        if (dd < bestD) { bestD = dd; best = p; }
      }
      if (best && bestD <= 0.6) return best.id;
    } else {
      for (const p of cands) {
        const d = p.d || {};
        if (!['foundation_sq', 'foundation_tri', 'floor_sq', 'floor_tri'].includes(p.type)) continue;
        if (Math.abs((Number(d.top) || 0) - base) > 0.15) continue;
        if (Array.isArray(d.poly)) {
          try { if (pointInPoly([bx, bz], d.poly)) return p.id; } catch (e) { /* fall through to distance */ }
        }
      }
      let best = null, bestD = Infinity;
      for (const p of cands) {
        const d = p.d || {};
        if (!['foundation_sq', 'foundation_tri', 'floor_sq', 'floor_tri'].includes(p.type)) continue;
        if (Math.abs((Number(d.top) || 0) - base) > 0.15) continue;
        const cx = Number(d.cx != null ? d.cx : d.x), cz = Number(d.cz != null ? d.cz : d.z);
        const dd = Math.hypot(cx - bx, cz - bz);
        if (dd < bestD) { bestD = dd; best = p; }
      }
      if (best && bestD <= 4.5) return best.id;
    }
    const own = S.peerBuilds.get(owner);
    return own && own.has(nid) ? own.get(nid) : (cands.length === 1 ? cands[0].id : null);
  }

  function applyRemoteDeployAdd(msg, instant, allowOwn) {
    if (!msg || !msg.uid || (msg.owner === S.id && !allowOwn)) return;
    if (findDeployByNet(msg.uid)) return;
    let peerDeploy = S.peerDeploys.get(msg.owner);
    if (!peerDeploy) { peerDeploy = new Map(); S.peerDeploys.set(msg.owner, peerDeploy); }
    const data = msg.data || {};
    const hostId = resolveRemoteHostId(data, msg.type, msg.owner);
    // A sleeping bag may be placed directly on the ground (no host build), so
    // host-less replicas are accepted for it; a Tool Cupboard sits on a slab.
    if (hostId == null && msg.type !== 'sleeping_bag') return;
    let rec = null;
    withRemoteApply(() => {
      if (isDoorType(msg.type)) {
        rec = placeDoor({ type: msg.type, hostId, x: data.x, z: data.z, base: data.base, yaw: data.yaw });
      } else if (msg.type === 'ladder') {
        rec = placeLadder({ hostId, x: data.x, z: data.z, base: data.base, yaw: data.yaw,
          normal: { x: data.nx, z: data.nz }, tangent: { x: data.tx, z: data.tz } });
      } else if (msg.type === 'furnace') {
        rec = placeFurnace({ hostId, supportId: hostId, x: data.x, z: data.z, base: data.base, yaw: data.yaw });
      } else if (msg.type === 'chest' || msg.type === 'small_chest') {
        rec = placeChest({ type: msg.type, hostId, supportId: hostId, x: data.x, z: data.z, base: data.base, yaw: data.yaw });
      } else if (msg.type === 'sleeping_bag' && typeof placeSleepingBagReplica === 'function') {
        rec = placeSleepingBagReplica(msg, hostId);
      } else if (msg.type === 'tool_cupboard' && typeof placeToolCupboardReplica === 'function') {
        rec = placeToolCupboardReplica(msg, hostId);
      }
      if (rec) {
        rec.netUid = msg.uid; rec.netNid = msg.nid; rec.netOwner = msg.owner;
        peerDeploy.set(msg.nid, rec.id);
        if (isDoorType(rec.type)) {
          applyDoorOpen(rec, data.open, instant !== false);
          if (data.lock) applyCodeLockState(rec, data.lock);
        }
        if (rec.type === 'furnace') applyFurnaceState(rec, msg.state);
        if (rec.type === 'chest' || rec.type === 'small_chest') applyChestState(rec, msg.state);
        if (rec.type === 'tool_cupboard') rec.authorized = Array.isArray(msg.authorized) ? msg.authorized.slice() : [];
        if (rec.type === 'sleeping_bag') {
          if (typeof data.name === 'string' && data.name) rec.name = data.name;
          if (Number.isFinite(Number(data.cooldownUntil))) rec.cooldownUntil = Number(data.cooldownUntil);
        }
      }
    });
  }

  function applyRemoteDeployRemove(uid) {
    const rec = findDeployByNet(uid);
    if (!rec) return;
    withRemoteApply(() => removeDeployable(rec));
  }

  // ---- Arrows embedded in players ----------------------------------------
  // A player-hit arrow is owned by the room but visually parented to its
  // victim. Its anchor is stored in the victim's local frame (feet origin,
  // body yaw) so translation and turning carry it along on every client. The
  // shooter captures the anchor at the exact hit frame; the server forwards it
  // with the arrow drop and includes it in snapshots for late joiners.
  const embedUp = new THREE.Vector3(0, 1, 0);
  const embedOffset = new THREE.Vector3();
  const embedWorldPos = new THREE.Vector3();
  const embedLocalPos = new THREE.Vector3();
  const embedYawQ = new THREE.Quaternion();
  const embedLocalQ = new THREE.Quaternion();

  function playerFrame(playerId) {
    if (playerId === S.id) return { position: pos, yaw };
    const r = S.players.get(playerId);
    if (!r || !r.avatar || !r.hasState) return null;
    return { position: r.avatar.root.position, yaw: r.avatar.root.rotation.y };
  }

  function capturePlayerEmbed(playerId, worldPos, worldQuat) {
    const frame = playerFrame(playerId);
    if (!frame) return null;
    embedYawQ.setFromAxisAngle(embedUp, frame.yaw);
    embedOffset.copy(worldPos).sub(frame.position).applyQuaternion(embedYawQ.clone().invert());
    embedLocalQ.copy(embedYawQ).invert().multiply(worldQuat).normalize();
    return { pos: embedOffset.toArray(), quat: embedLocalQ.toArray() };
  }

  // Runs after updateRemotePlayers so a remote victim's root is already at
  // this frame's interpolated position/yaw. Works identically for the locally
  // owned arrow (shooter), the victim's remote drop and observers' drops.
  function updateEmbeddedDrops() {
    for (const rec of dropped) {
      if (!rec.stuckTo || !Array.isArray(rec.embedPos) || !Array.isArray(rec.embedQuat)) continue;
      const frame = playerFrame(rec.stuckTo);
      if (!frame) continue;
      embedYawQ.setFromAxisAngle(embedUp, frame.yaw);
      embedLocalPos.fromArray(rec.embedPos);
      embedWorldPos.copy(embedLocalPos).applyQuaternion(embedYawQ).add(frame.position);
      embedLocalQ.fromArray(rec.embedQuat).normalize();
      rec.mesh.position.copy(embedWorldPos);
      rec.mesh.quaternion.copy(embedYawQ).multiply(embedLocalQ);
    }
  }

  // Server hit replies own the whole outcome: remove any still-flying copy
  // (local or remote), replace/adopt the shared arrow drop under the same
  // network uid, and store the server-computed victim-local anchor.
  function adoptServerArrowDrop(msg) {
    const rm = msg && msg.rec;
    if (!rm || !rm.uid || !Array.isArray(rm.embedPos) || !Array.isArray(rm.embedQuat)) return;
    for (let i = flyingArrows.length - 1; i >= 0; i--) {
      if (flyingArrows[i].netUid !== msg.uid) continue;
      scene.remove(flyingArrows[i].mesh);
      flyingArrows.splice(i, 1);
    }
    removeRemoteArrow(msg.uid);
    const isRemote = rm.owner !== S.id;
    let rec = dropped.find((d) => d.netUid === rm.uid);
    if (!rec) {
      const mesh = buildItemMesh('arrow');
      if (!mesh) return;
      mesh.position.fromArray(rm.pos || [0, 0, 0]);
      mesh.quaternion.fromArray(rm.quat || [0, 0, 0, 1]);
      scene.add(mesh);
      rec = { id: 'arrow', count: 1, mesh, vel: new THREE.Vector3(), remote: isRemote, netUid: rm.uid };
      dropped.push(rec);
    }
    rec.id = 'arrow'; rec.count = 1; rec.remote = isRemote; rec.netUid = rm.uid; rec.netOwner = rm.owner;
    rec.sleeping = true; rec.stuck = true; rec.arrow = true; rec.playerHit = true;
    rec.stuckTo = String(rm.stuckTo || '');
    rec.embedPos = rm.embedPos.map(Number); rec.embedQuat = rm.embedQuat.map(Number);
    rec.vel.set(0, 0, 0);
    rec.netPos = new THREE.Vector3().fromArray(rm.pos || [0, 0, 0]);
    rec.netQuat = new THREE.Quaternion().fromArray(rm.quat || [0, 0, 0, 1]);
    if (rec.remote) { rec.mesh.position.copy(rec.netPos); rec.mesh.quaternion.copy(rec.netQuat); }
    updateEmbeddedDrops();
  }

  function addRemoteDrop(recMsg, allowOwn) {
    if (!recMsg || !recMsg.uid) return null;
    if (dropped.some((d) => d.netUid === recMsg.uid)) return null;
    const own = recMsg.owner === S.id;
    if (own && !allowOwn) return null;
    const mesh = buildItemMesh(recMsg.id);
    if (!mesh) return null;
    mesh.position.fromArray(recMsg.pos || [0, 0, 0]);
    mesh.quaternion.fromArray(recMsg.quat || [0, 0, 0, 1]);
    scene.add(mesh);
    const rec = {
      id: recMsg.id, count: recMsg.count, mesh, vel: new THREE.Vector3(),
      // Own drops restored from a snapshot stay locally owned so a mid-air
      // one can settle and stream its resting transform; other drops use the
      // normal replicated remote representation.
      sleeping: !!recMsg.sleeping, remote: !own, netUid: recMsg.uid, netOwner: recMsg.owner,
      stuck: !!recMsg.stuck, arrow: !!recMsg.arrow,
      netPos: new THREE.Vector3().fromArray(recMsg.pos || [0, 0, 0]),
      netQuat: new THREE.Quaternion().fromArray(recMsg.quat || [0, 0, 0, 1]),
    };
    if (recMsg.stuckTo && Array.isArray(recMsg.embedPos) && recMsg.embedPos.length === 3 && Array.isArray(recMsg.embedQuat) && recMsg.embedQuat.length === 4) {
      rec.stuckTo = String(recMsg.stuckTo);
      rec.embedPos = recMsg.embedPos.map(Number);
      rec.embedQuat = recMsg.embedQuat.map(Number);
    }
    if (rec.arrow && Array.isArray(recMsg.supportPoint) && recMsg.supportPoint.length === 3) {
      rec.supportPoint = recMsg.supportPoint.map(Number);
      rec.supportKind = recMsg.supportKind || 'terrain';
      const host = rec.supportKind === 'terrain' ? null : classifyArrowSupport(rec.supportPoint[0], rec.supportPoint[1], rec.supportPoint[2]);
      if (host) rec.supportRef = host.ref;
    }
    if (rec.arrow && recMsg.detached) {
      rec.detached = true; rec.stuck = false; rec.sleeping = !!recMsg.sleeping;
    }
    if (rec.id === 'c4' && recMsg.c4Armed) {
      rec.c4Live = true; rec.explosive = true; rec.fuseMs = C4_FUSE_MS;
      rec.c4Phase = 'armed'; rec.c4TargetKind = recMsg.c4TargetKind || 'ground';
      rec.c4TargetUid = recMsg.c4TargetUid || null;
      rec.endsAt = performance.now() + Math.max(0, Number(recMsg.c4EndsAt) - Date.now());
      rec.fuseRemainingMs = Math.max(0, rec.endsAt - performance.now());
      rec.stuck = rec.c4TargetKind !== 'ground'; rec.sleeping = true;
      attachC4ToTarget(rec);
    } else if (rec.id === 'c4' && recMsg.c4Live === true) {
      // Live charge thrown by the owner's left click; the owner simulates its
      // flight and this replica simply follows the streamed transform.
      rec.c4Live = true; rec.explosive = true; rec.fuseMs = C4_FUSE_MS;
      rec.c4Phase = 'flying'; rec.fuseRemainingMs = C4_FUSE_MS; rec.endsAt = 0;
      rec.stuck = false; rec.sleeping = !!recMsg.sleeping;
    }
    // A C4 with neither flag is an inert stack dragged out of a backpack or
    // inventory: no phase, never arms, and stays eligible for E pickup.
    dropped.push(rec);
    return rec;
  }

  function applyDropUpdate(msg) {
    if (!msg || msg.by === S.id) return;
    const rec = dropped.find((d) => d.netUid === msg.uid);
    if (!rec || !rec.remote) return;
    if (msg.detached && rec.arrow && !rec.detached) detachArrow(rec, 'owner-detached');
    rec.netPos.fromArray(msg.pos); rec.netQuat.fromArray(msg.quat); rec.sleeping = !!msg.sleeping;
  }

  function applyDropRemove(uid) {
    for (let i = dropped.length - 1; i >= 0; i--) {
      const rec = dropped[i];
      if (rec.netUid !== uid) continue;
      if (rec.mesh.parent) rec.mesh.parent.remove(rec.mesh); else scene.remove(rec.mesh);
      if (target === rec) target = null;
      dropped.splice(i, 1);
      return;
    }
  }

  function updateRemoteDrops(dt) {
    const ease = 1 - Math.exp(-dt * 24);
    for (const rec of dropped) {
      if (!rec.remote) continue;
      if (rec.stuckTo) continue; // driven by the victim's frame in updateEmbeddedDrops
      if (rec.detached && !isPlayerPresent(rec.netOwner)) continue; // ownerless fallback: local gravity simulation
      rec.mesh.position.lerp(rec.netPos, ease);
      rec.mesh.quaternion.slerp(rec.netQuat, ease);
      if (rec.sleeping && rec.mesh.position.distanceToSquared(rec.netPos) < 1e-6) {
        rec.mesh.position.copy(rec.netPos); rec.mesh.quaternion.copy(rec.netQuat);
      }
    }
  }

  function updateRemoteArrowMesh(ra) {
    ra.mesh.position.copy(ra.tip).addScaledVector(ra.dir, -ARROW_LEN * 0.5);
    ra.mesh.quaternion.setFromUnitVectors(_arrowZ, ra.dir);
  }

  function clearRemoteArrows() {
    for (const ra of S.remoteArrows.values()) scene.remove(ra.mesh);
    S.remoteArrows.clear();
  }

  function removeRemoteArrow(uid) {
    const ra = S.remoteArrows.get(uid);
    if (!ra) return;
    scene.remove(ra.mesh);
    S.remoteArrows.delete(uid);
  }

  function addRemoteArrow(a, allowOwn) {
    if (!a || !a.uid || (a.owner === S.id && !allowOwn) || S.remoteArrows.has(a.uid)) return;
    const mesh = buildArrowMesh(1);
    mesh.userData.isArrowProjectile = true;
    scene.add(mesh);
    const dir = new THREE.Vector3().fromArray(a.dir || [0, 0, -1]);
    if (dir.lengthSq() < 0.25) dir.set(0, 0, -1);
    dir.normalize();
    const ra = {
      uid: a.uid, dropUid: a.dropUid, owner: a.owner, mesh,
      tip: new THREE.Vector3().fromArray(a.tip || [0, 0, 0]),
      vel: new THREE.Vector3().fromArray(a.vel || [0, 0, 0]), dir, age: Math.max(0, Number(a.age) || 0),
    };
    updateRemoteArrowMesh(ra);
    S.remoteArrows.set(ra.uid, ra);
  }

  function updateRemoteArrowsNetwork(msg) {
    const ra = S.remoteArrows.get(msg.uid);
    if (!ra) return;
    if (msg.tip) ra.tip.fromArray(msg.tip);
    if (msg.vel) ra.vel.fromArray(msg.vel);
    if (msg.dir) {
      ra.dir.fromArray(msg.dir);
      if (ra.dir.lengthSq() < 0.25) ra.dir.set(0, 0, -1);
      ra.dir.normalize();
    }
    if (Number.isFinite(msg.age)) ra.age = msg.age;
    updateRemoteArrowMesh(ra);
  }

  function updateRemoteArrows(dt) {
    for (const ra of S.remoteArrows.values()) {
      ra.age += dt;
      ra.vel.y -= ARROW_GRAVITY * dt;
      ra.tip.addScaledVector(ra.vel, dt);
      if (ra.vel.lengthSq() > 1) ra.dir.copy(ra.vel).normalize();
      updateRemoteArrowMesh(ra);
      if (ra.age > ARROW_MAX_AGE + 5) removeRemoteArrow(ra.uid);
    }
  }

  function applyTreeHit(msg) {
    const tree = findTreeByNetIndex(msg.i);
    if (!tree) return;
    const wasAlive = tree.state === 'alive';
    if (msg.by !== S.id && wasAlive && msg.hit) {
      const hit = {
        object: tree.mesh, instanceId: tree.inst,
        point: new THREE.Vector3().fromArray(msg.hit.point),
        face: { normal: new THREE.Vector3().fromArray(msg.hit.normal) },
      };
      addChopDecal(tree, hit);
      const p = new THREE.Vector3().fromArray(msg.hit.point);
      const ray = new THREE.Vector3().fromArray(msg.hit.ray);
      spawnToolSparks(p, ray.clone().negate(), 'axe', 'tree', 15);
    }
    tree.health = Math.max(0, Number(msg.health) || 0);
    if (msg.fell || tree.health <= 0) {
      if (tree.state === 'alive') {
        const fd = msg.fallDir || [1, 0];
        startFell(tree, { x: fd[0], z: fd[1] });
      }
    }
  }

  function applyLogHit(msg) {
    const c = logColliders[msg.i];
    if (!c || c.tag !== 'log') return;
    const wasAlive = !!c.alive && c.health > 0;
    if (msg.by !== S.id && wasAlive && msg.hit) {
      const hit = {
        object: logMesh, instanceId: c.idx,
        point: new THREE.Vector3().fromArray(msg.hit.point),
        face: { normal: new THREE.Vector3().fromArray(msg.hit.normal) },
      };
      addLogDecal(c, hit);
      const p = new THREE.Vector3().fromArray(msg.hit.point);
      const ray = new THREE.Vector3().fromArray(msg.hit.ray);
      spawnToolSparks(p, ray.clone().negate(), 'axe', 'log', 15);
    }
    c.health = Math.max(0, Number(msg.health) || 0);
    if (!msg.alive && c.alive) startLogDecay(c);
  }

  function applyResourceHit(msg) {
    const node = resourceNodes.find((n) => n.id === msg.id);
    if (!node) return;
    const wasAlive = node.alive;
    if (msg.by !== S.id && wasAlive && msg.hit) {
      const p = new THREE.Vector3().fromArray(msg.hit.point);
      const ray = new THREE.Vector3().fromArray(msg.hit.ray);
      const count = node.type === 'metal' ? 18 : node.type === HIGH_QUALITY_RESOURCE_KIND ? 22 : 14;
      spawnToolSparks(p, ray.clone().negate(), 'pickaxe', node.type, count);
    }
    node.health = Math.max(0, Number(msg.health) || 0);
    node.hitsTaken = Math.max(0, Number(msg.hitsTaken) || 0);
    if (!msg.alive && wasAlive) {
      node.alive = false;
      node.deadAt = performance.now();
      scene.remove(node.mesh);
      if (node.collider) removeCollider(node.collider);
    }
  }

  function applyRemoteHempPick(msg) {
    const bush = hempBushes.find((b) => b.id === msg.id);
    if (!bush || !bush.alive) return;
    bush.alive = false;
    bush.deadAt = performance.now();
    if (typeof msg.by === 'string') bush.pickedBy = msg.by;
    setHempBushMatrix(bush);
  }
  // Authoritative +5 bandage completion. The local user already updated the
  // HUD at the end of the timer; observers and late state echoes converge here.
  function applyPlayerHeal(msg) {
    if (!msg || !msg.target) return;
    const hp = Math.max(0, Math.min(MAX_HEALTH, Number(msg.health)));
    if (!Number.isFinite(hp)) return;
    if (msg.target === S.id) {
      if (hp > health) { health = hp; renderVitals(); }
      return;
    }
    const r = S.players.get(String(msg.target));
    if (r) { r.health = hp; if (r.target) r.target.health = hp; S.hudDirty = true; }
  }
  function applyPlayerFed(msg) {
    if (!msg || !msg.target) return;
    const h = netVital(msg.hunger, hunger);
    const w = netVital(msg.water, waterLevel);
    if (msg.target === S.id) {
      const hChanged = h > hunger, wChanged = w > waterLevel;
      if (hChanged) hunger = h;
      if (wChanged) waterLevel = w;
      if (hChanged || wChanged) renderVitals();
      return;
    }
    const r = S.players.get(String(msg.target));
    if (r) {
      const nh = netVital(msg.hunger, r.hunger), nw = netVital(msg.water, r.water);
      if (nh > r.hunger) { r.hunger = nh; if (r.target) r.target.hunger = r.hunger; S.hudDirty = true; }
      if (nw > r.water) { r.water = nw; if (r.target) r.target.water = r.water; S.hudDirty = true; }
    }
  }

  // ---- Persistent character restore / loadout sync -----------------------
  // The client owns its carried inventory and gun magazines, so it streams a
  // compact loadout snapshot whenever those change (and right after welcome).
  // The room stores it in the persistent player profile. On a restored
  // welcome the same data is applied back before the first frame.
  function loadoutSnapshotNow() {
    const inventory = playerDead ? new Array(inv.length).fill(null)
      : inv.map((s) => s && s.id && s.count > 0 ? { id: s.id, count: s.count } : null);
    return {
      inventory,
      selected: Math.max(0, Math.min(5, Math.floor(Number(selected) || 0))),
      guns: { magazines: {
        rifle: THREE.MathUtils.clamp(Math.floor(Number(GUN.magazines.rifle) || 0), 0, GUN_SPECS.rifle.magazine),
        uzi: THREE.MathUtils.clamp(Math.floor(Number(GUN.magazines.uzi) || 0), 0, GUN_SPECS.uzi.magazine),
      } },
      bow: { chambered: BOW.chambered > 0 ? 1 : 0 },
      equipment: (typeof operatorEquipmentSnapshot === 'function') ? operatorEquipmentSnapshot() : {},
    };
  }

  function syncLoadoutNow(force) {
    if (!client.online) return false;
    const payload = loadoutSnapshotNow();
    const key = JSON.stringify(payload);
    if (!force && key === S.lastLoadoutKey) return false;
    S.lastLoadoutKey = key;
    return client.op('player:loadout', payload);
  }

  function restoreLocalLoadout(you) {
    if (typeof applyOperatorEquipment === 'function') applyOperatorEquipment(you && you.equipment ? you.equipment : {});
    if (Array.isArray(you.inventory)) {
      for (let i = 0; i < inv.length; i++) {
        const s = you.inventory[i];
        const def = s && typeof s.id === 'string' ? ITEMS[s.id] : null;
        const count = s ? Math.floor(Number(s.count)) : 0;
        // The server already sanitized this persistent loadout. Preserve a
        // legitimate oversized /give stack instead of clamping it back to the
        // item's ordinary stack cap on rejoin.
        inv[i] = def && count > 0 ? { id: s.id, count: Math.min(Number.MAX_SAFE_INTEGER, count) } : null;
      }
    }
    // Never carry a pre-restore reload/trigger over the restored magazines.
    cancelGunActions();
    const gm = you.guns && you.guns.magazines;
    if (gm) {
      for (const weapon of ['rifle', 'uzi']) {
        const n = Math.floor(Number(gm[weapon]));
        if (Number.isFinite(n)) GUN.magazines[weapon] = Math.max(0, Math.min(GUN_SPECS[weapon].magazine, n));
      }
    }
    GUN.triggerHeld = false; GUN.triggerWeapon = null;
    BOW.chambered = you.bow && you.bow.chambered ? 1 : 0;
    BOW.drawing = false; BOW.ready = false; BOW.rmbHeld = false; BOW.drawT = 0; BOW.returnT = 0;
    if (vmBowArrow) vmBowArrow.visible = false;
    selected = THREE.MathUtils.clamp(Math.floor(Number(you.selected) || 0), 0, 5);
    renderSlots();
    selectHotbar(selected);
  }

  function restoreLocalPlayerFromProfile(you) {
    restoreLocalLoadout(you);
    const p = you.player && typeof you.player === 'object' ? you.player : null;
    if (p) {
      if ([p.x, p.y, p.z].every((v) => Number.isFinite(Number(v)))) {
        pos.set(Number(p.x), Number(p.y), Number(p.z));
        vel.set(0, 0, 0); onGround = p.onGround !== false; landPause = 0;
      }
      if (Number.isFinite(Number(p.yaw))) yaw = Number(p.yaw);
      if (Number.isFinite(Number(p.headYaw))) headYaw = Number(p.headYaw); else headYaw = yaw;
      if (Number.isFinite(Number(p.pitch))) pitch = THREE.MathUtils.clamp(Number(p.pitch), -1.45, 1.45);
      const hp = netVital(p.health, health);
      playerDead = !(p.alive !== false && hp > 0);
      health = playerDead ? 0 : hp; hunger = netVital(p.hunger, MAX_HUNGER); waterLevel = netVital(p.water, MAX_WATER);
      lastDamage = null; deathCause = playerDead ? 'damage' : '';
      for (const k in keys) keys[k] = false;
      altHeld = false; altSnapT = 0; playerSprinting = false;
      primaryHeld = false; ladderLaunch = false; ladderJumpLatch = false; ladderJumpTicks = 0;
      if (playerDead) {
        document.body.classList.add('player-dead');
        if (deathEl) { deathEl.classList.add('open'); deathEl.setAttribute('aria-hidden', 'false'); }
        if (deathMessageEl) deathMessageEl.textContent = deathMessageFor(deathCause);
      } else {
        document.body.classList.remove('player-dead');
        if (deathEl) { deathEl.classList.remove('open'); deathEl.setAttribute('aria-hidden', 'true'); }
      }
    }
    renderSlots(); renderVitals(); syncOverlay();
  }

  // A token the server has no saved profile for (fresh token, or the state
  // file was deleted while this page stayed open) starts a clean character:
  // never re-upload the old in-memory progress as if it were saved state.
  function resetLocalCharacterForFreshIdentity() {
    health = MAX_HEALTH; hunger = MAX_HUNGER; waterLevel = MAX_WATER; playerDead = false;
    lastDamage = null; deathCause = '';
    document.body.classList.remove('player-dead');
    if (deathEl) { deathEl.classList.remove('open'); deathEl.setAttribute('aria-hidden', 'true'); }
    for (const k in keys) keys[k] = false;
    altHeld = false; altSnapT = 0; playerSprinting = false;
    ladderLaunch = false; ladderJumpLatch = false; ladderJumpTicks = 0; primaryHeld = false;
    const [sx, , sz] = SPAWN;
    pos.set(sx, sampleTerrain(sx, sz), sz); vel.set(0, 0, 0); onGround = true; landPause = 0;
    yaw = Math.atan2(sx - cabin.x, sz - cabin.z); headYaw = yaw; pitch = 0;
    const fresh = makeDefaultInventory();
    for (let i = 0; i < inv.length; i++) inv[i] = fresh[i];
    cancelGunActions();
    GUN.magazines.rifle = GUN_SPECS.rifle.magazine; GUN.magazines.uzi = GUN_SPECS.uzi.magazine;
    GUN.triggerHeld = false; GUN.triggerWeapon = null;
    BOW.chambered = 0; BOW.drawing = false; BOW.ready = false; BOW.rmbHeld = false; BOW.drawT = 0; BOW.returnT = 0;
    if (vmBowArrow) vmBowArrow.visible = false;
    selected = 0; renderSlots(); selectHotbar(0); renderVitals(); syncOverlay();
  }

  // Keep client-generated "<own id>:bN", ":eN", ":dN" and ":aN" identifiers
  // unique after restored own records are loaded into the fresh local world.
  function raiseLocalCountersFromSnapshot(snap) {
    let maxBuild = 0, maxDeploy = 0, maxSeq = 0;
    for (const b of snap.builds || []) if (b && b.owner === S.id) maxBuild = Math.max(maxBuild, Number(b.nid) || 0);
    for (const d of snap.deployables || []) if (d && d.owner === S.id) maxDeploy = Math.max(maxDeploy, Number(d.nid) || 0);
    const suffix = (uid, letter) => {
      if (typeof uid !== 'string' || !uid.startsWith(S.id + ':' + letter)) return 0;
      const n = Number(uid.slice(S.id.length + 2));
      return Number.isSafeInteger(n) && n > 0 ? n : 0;
    };
    for (const d of snap.drops || []) if (d && d.owner === S.id) maxSeq = Math.max(maxSeq, suffix(d.uid, 'd'));
    for (const a of snap.arrows || []) if (a && a.owner === S.id) maxSeq = Math.max(maxSeq, suffix(a.uid, 'a'), suffix(a.dropUid, 'd'));
    BUILD.nextId = Math.max(BUILD.nextId, maxBuild + 1);
    DEPLOY.nextId = Math.max(DEPLOY.nextId, maxDeploy + 1);
    S.localSeq = Math.max(S.localSeq, maxSeq + 1);
  }

  function applyWelcome(msg) {
    const wasWelcomed = S.everWelcomed;
    S.id = msg.id; S.name = msg.name; S.color = msg.color; S.room = msg.room;
    S.operator = !!(msg.you && msg.you.operator === true);
    client.name = msg.name || client.name;
    S.online = true; S.everWelcomed = true; S.hudDirty = true;
    // The deterministic static scenery colliders (including the original
    // cabin boxes) exist before any restored/spawned dynamic structures are
    // applied below. Remember the original type-4 cabin-only set for /walkto
    // static-obstacle sync; types 0/2/3 are always current terrain obstacles.
    if (!S.navBaseColliders) S.navBaseColliders = new Set(colliders.filter((c) => c && c.t === 4));
    S.navSyncSig = null; S.navSyncTimer = 0; S.navDirty = true; S.navCatalogSig = null; S.navCircles = []; S.navFlat = []; S.navCircleCache = new WeakMap();
    resetChatHistory(msg.chat || []);
    resetWorkerTasks(msg.tasks || []);
    S.localSeq = 1; S.peerBuilds.clear(); S.peerDeploys.clear(); clearRemotePlayers();
    S.sceneryLast.clear(); S.sceneryTimer = 0;
    resetDynamicWorld();
    timeOfDay = ((Number(msg.clock && msg.clock.timeOfDay) || 0) % 1 + 1) % 1;
    for (const p of msg.players || []) {
      if (p.id === S.id) continue;
      addRosterPlayer(p);
      if (p.ready) applyRemotePlayerState(p);
    }
    const snap = msg.snapshot || {};
    withRemoteApply(() => {
      for (const t of snap.trees || []) {
        let tree = findTreeByNetIndex(t.i);
        if (!tree && t.spawned) tree = applyCommandTreeSpawn(t);
        if (!tree) continue;
        if (t.respawned && Number.isFinite(Number(t.x))) respawnApplyTree(t);
        tree.health = Number(t.health) || 0;
        if (t.state === 'gone') { finishTreeGone(tree); if (t.goneAt) tree.deadAt = performance.now() - Math.max(0, Date.now() - t.goneAt); }
        else if (t.state === 'falling') startFell(tree, { x: (t.fallDir || [1, 0])[0], z: (t.fallDir || [1, 0])[1] });
      }
      for (const l of snap.logs || []) {
        const c = logColliders[l.i]; if (!c || c.tag !== 'log') continue;
        c.health = Number(l.health) || 0;
        if (l.gone) finishLogGone(c);
        else if (!l.alive) { c.health = 0; if (c.alive) startLogDecay(c); }
      }
      for (const r of snap.resources || []) {
        let node = resourceNodes.find((n) => n.id === r.id);
        if (!node && r.spawned) node = applyCommandResourceSpawn(r);
        if (!node) continue;
        if (r.respawned) respawnApplyNode(r);
        node.health = Number(r.health) || 0; node.hitsTaken = Number(r.hitsTaken) || 0;
        if (!r.alive) { node.alive = false; node.deadAt = performance.now() - Math.max(0, Date.now() - (Number(r.diedAt) || Date.now())); scene.remove(node.mesh); if (node.collider) removeCollider(node.collider); }
      }
      for (const h of snap.hemp || []) {
        if (!h) continue;
        if (!hempBushes.some((b) => b.id === h.id) && h.spawned) applyCommandHempSpawn(h);
        if (h.alive === false) applyRemoteHempPick(h); else if (h.respawned) respawnApplyHemp(h);
      }
      for (const b of snap.berries || []) for (const index of Object.keys((b && b.picked) || {})) markBerryPicked(b.id, Number(index), performance.now());
      // Restored records may be owned by this same player (same persistent
      // id), so the snapshot path must accept own ids unlike live broadcasts.
      for (const b of snap.builds || []) applyRemoteBuildAdd(b, true);
      for (const d of snap.deployables || []) applyRemoteDeployAdd(d, true, true);
      for (const d of snap.drops || []) addRemoteDrop(d, true);
      for (const a of snap.arrows || []) addRemoteArrow(a, true);
      for (const b of snap.backpacks || []) upsertBackpack(b);
    });
    raiseLocalCountersFromSnapshot(snap);
    const you = msg.you && typeof msg.you === 'object' ? msg.you : null;
    if (you) {
      if (you.restored) restoreLocalPlayerFromProfile(you);
      else if (wasWelcomed) resetLocalCharacterForFreshIdentity();
    }
    S.stateTimer = 0; S.hudTimer = 0; S.loadoutTimer = 0.1; S.lastLoadoutKey = '';
    syncLoadoutNow(true);
    renderHud();
  }

  // The room detects an arrow/player contact, computes the zone and damage,
  // and broadcasts this single authoritative result. Every client adopts the
  // same embedded-arrow record. The shooter records the hit/blood here (there
  // is no client prediction to reconcile); observers paint the same splatter;
  // only the victim lowers local health/HUD, and gets no self-splatter.
  function applyPlayerHit(msg) {
    if (!msg || !msg.target) return;
    const targetId = String(msg.target);
    const newHealth = netVital(msg.health, 0);
    const zone = msg.zone === 'headshot' ? 'headshot' : 'body';
    const point = Array.isArray(msg.point) && msg.point.length === 3 && msg.point.every(Number.isFinite)
      ? new THREE.Vector3(Number(msg.point[0]), Number(msg.point[1]), Number(msg.point[2])) : null;
    let incoming = Array.isArray(msg.dir) && msg.dir.length === 3 && msg.dir.every(Number.isFinite)
      ? new THREE.Vector3(Number(msg.dir[0]), Number(msg.dir[1]), Number(msg.dir[2])) : null;
    if (incoming && incoming.lengthSq() < 1e-12) incoming = null;
    const gunWeapon = msg.weapon === 'rifle' || msg.weapon === 'uzi' ? msg.weapon : null;
    const gunSpec = gunWeapon ? GUN_SPECS[gunWeapon] : null;
    if (msg.rec) adoptServerArrowDrop(msg);
    if (targetId === S.id) {
      const delta = health - newHealth;
      if (delta > 0) damagePlayer(delta, gunWeapon || (zone === 'headshot' ? 'headshot' : 'arrow'));
      return;
    }
    const r = S.players.get(targetId);
    if (r) {
      const wasAlive = r.alive;
      r.health = newHealth; r.alive = msg.alive !== false && newHealth > 0;
      if (!r.alive) r.diedAt = Number(msg.diedAt) || Date.now();
      if (wasAlive && !r.alive && !r.corpseSpawned) {
        // Arrow death is known immediately from the authoritative hit packet;
        // hide the avatar now rather than waiting for the next state echo.
        r.avatar.update(0, r.display || r.target || {});
        spawnCorpseFromAvatar(r.avatar, r.id, r.name);
        r.corpseSpawned = true;
        r.avatar.root.visible = false;
      }
    }
    if (msg.attacker === S.id) {
      if (gunSpec) {
        // Gun hits share the arrow blood pipeline, but keep their own shot
        // statistics so the bow's diagnostics stay bow-only.
        const gs = GUN.stats;
        gs.hits++;
        if (zone === 'headshot') gs.headshotHits++; else gs.bodyHits++;
        gs.confirmedHits++;
        gs.lastTarget = targetId; gs.lastTargetName = r ? r.name : null; gs.lastZone = zone;
        gs.lastDamage = Number(msg.damage) || gunSpec.damage[zone === 'headshot' ? 'headshot' : 'body'];
        gs.lastPoint = Array.isArray(msg.point) ? msg.point.map((n) => +Number(n).toFixed(3)) : null;
        gs.lastWeapon = gunWeapon; gs.lastShotId = msg.shotId ?? null;
        // The local tracer is already in flight toward its range/world endpoint;
        // snap its destination to the room's authoritative player-hit point.
        shortenLocalGunTracer(msg.point);
        if (point) spawnBloodSplatter(point, incoming, zone, targetId);
        return;
      }
      ARROW_HIT_STATS.hits++;
      if (zone === 'headshot') ARROW_HIT_STATS.headshotHits++; else ARROW_HIT_STATS.bodyHits++;
      ARROW_HIT_STATS.lastTarget = targetId;
      ARROW_HIT_STATS.lastTargetName = r ? r.name : null;
      ARROW_HIT_STATS.lastZone = zone;
      ARROW_HIT_STATS.lastDamage = Number(msg.damage) || (zone === 'headshot' ? ARROW_DAMAGE_HEADSHOT : ARROW_DAMAGE_BODY);
      ARROW_HIT_STATS.lastPoint = Array.isArray(msg.point) ? msg.point.map((n) => +Number(n).toFixed(3)) : null;
      ARROW_HIT_STATS.lastUid = msg.uid || null;
      ARROW_HIT_STATS.lastMesh = zone === 'headshot' ? 'server-head' : 'server-body';
      if (point) spawnBloodSplatter(point, incoming, zone, targetId);
      ARROW_HIT_STATS.confirmedHits++;
      ARROW_HIT_STATS.lastServerHealth = newHealth;
      return;
    }
    if (point) spawnBloodSplatter(point, incoming, zone, targetId);
  }

  // Every accepted gun:fire is broadcast (including misses). Observers animate
  // the shooter's third-person GLB recoil, flash at its real muzzle, fire the
  // proper audio with thresholded distance mixing, and launch a white tracer.
  function applyRemoteGunShot(msg) {
    if (!msg) return false;
    const weapon = msg.weapon === 'rifle' || msg.weapon === 'uzi' ? msg.weapon : null;
    if (msg.attacker === S.id) {
      // Our own public echo is not remote feedback (no second sound, recoil or
      // tracer), but it authoritatively confirms where this local bullet
      // landed. A player hit sparks at hitPoint; a solid miss at its world end.
      // A range/sky miss (worldHit:false) produces no mid-air sparks.
      if (!weapon) return false;
      if (msg.hit && Array.isArray(msg.hitPoint)) spawnGunImpactSparks(msg.hitPoint, msg.dir, weapon, 'local');
      else if (msg.worldHit && Array.isArray(msg.end)) spawnGunImpactSparks(msg.end, msg.dir, weapon, 'local');
      return false;
    }
    const r = S.players.get(String(msg.attacker));
    if (!weapon || !r || !r.avatar || !r.hasState) return false;
    if (!GUN_AUDIO.buffers[weapon]) GUN_AUDIO.preload();
    if (r.target) r.target.tool = weapon;
    if (!r.avatar.guns[weapon] || r.avatar._tool !== weapon) r.avatar.setTool(weapon);
    r.avatar.fireGun(weapon, msg);
    r.avatar.root.updateMatrixWorld(true);
    const muzzle = r.avatar.getHeldGunMuzzleWorld(new THREE.Vector3());
    if (!muzzle) return false;
    const dir = Array.isArray(msg.dir) && msg.dir.length === 3 ? msg.dir.map(Number) : [0, 0, -1];
    let end = null;
    if (Array.isArray(msg.end) && msg.end.length === 3 && msg.end.every(Number.isFinite)) end = msg.end.map(Number);
    else if (Array.isArray(msg.hitPoint) && msg.hitPoint.length === 3) end = msg.hitPoint.map(Number);
    else if (Array.isArray(msg.origin) && msg.origin.length === 3) {
      const t = Math.max(0, Number(msg.maxRange) || 180);
      end = [msg.origin[0] + dir[0] * t, msg.origin[1] + dir[1] * t, msg.origin[2] + dir[2] * t];
    }
    if (!end) return false;
    S.lastRemoteGunShot = { attacker: r.id, weapon, shotId: msg.shotId ?? null, at: performance.now(), muzzle: muzzle.toArray(), end };
    gunAPI.receiveRemoteShot({ attacker: r.id, weapon, shotId: msg.shotId ?? null, muzzle: muzzle.toArray(),
      end, direction: dir, shotOrigin: Array.isArray(msg.origin) ? msg.origin : null });
    if (msg.hit || msg.worldHit) spawnGunImpactSparks(end, dir, weapon, 'remote');
    return true;
  }

  // ---- optional /navmesh nearby-points overlay -----------------------------
  // The server sends only a local window of nodes (default 28 m around the
  // player) plus a colour category per point: 0 terrain, 1..6 storey 0..5+,
  // 9 = blocked by live scenery (trees/nodes/rocks). Drawn as one THREE.Points
  // cloud with depthTest off so it is visible through walls; /navmesh off (or
  // another snapshot) replaces/removes it. Never a whole-world mesh.
  let navMeshPointsObject = null;
  function clearNavMeshPoints() {
    if (!navMeshPointsObject) return;
    scene.remove(navMeshPointsObject);
    if (navMeshPointsObject.geometry) navMeshPointsObject.geometry.dispose();
    if (navMeshPointsObject.material) navMeshPointsObject.material.dispose();
    navMeshPointsObject = null;
  }
  function applyNavMeshMessage(msg) {
    if (!msg || msg.on === false || !Array.isArray(msg.nodes) || msg.nodes.length < 4) { clearNavMeshPoints(); return; }
    clearNavMeshPoints();
    const palette = [0x35e06a, 0x2aa7ff, 0xff9f1c, 0xff4fd8, 0xfff04a, 0x9a7bff, 0x30e0d0];
    const arr = msg.nodes, count = Math.floor(arr.length / 4);
    const pos = new Float32Array(count * 3), col = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const x = arr[i * 4], y = arr[i * 4 + 1], z = arr[i * 4 + 2], cat = arr[i * 4 + 3] | 0;
      pos[i * 3] = x; pos[i * 3 + 1] = y + 0.06; pos[i * 3 + 2] = z;
      const c = cat === 9 ? 0xff2a2a : (palette[cat] !== undefined ? palette[cat] : 0xffffff);
      col[i * 3] = ((c >> 16) & 255) / 255; col[i * 3 + 1] = ((c >> 8) & 255) / 255; col[i * 3 + 2] = (c & 255) / 255;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const mat = new THREE.PointsMaterial({ size: Number(msg.pointSize) || 0.16, vertexColors: true, sizeAttenuation: true, depthTest: false, depthWrite: false, transparent: true, opacity: 0.95 });
    navMeshPointsObject = new THREE.Points(geo, mat);
    navMeshPointsObject.name = 'navmesh-debug-points';
    navMeshPointsObject.frustumCulled = false;
    navMeshPointsObject.renderOrder = 100000;
    scene.add(navMeshPointsObject);
  }

  // Server-authoritative inventory snapshot: build:add/build:upgrade charges
  // are applied to the room's profile copy first, then pushed here so the local
  // hotbar/inventory and the next loadout stream match exactly.
  function applyInventorySet(msg) {
    if (!msg || !Array.isArray(msg.inventory)) return false;
    for (let i = 0; i < inv.length; i++) {
      const s = msg.inventory[i];
      const def = s && typeof s.id === 'string' ? ITEMS[s.id] : null;
      const count = s ? Math.floor(Number(s.count)) : 0;
      inv[i] = def && count > 0 ? { id: s.id, count: Math.min(Number.MAX_SAFE_INTEGER, count) } : null;
    }
    S.lastInventorySet = { reason: msg.reason || '', uid: msg.uid || null, cost: msg.cost || null, at: performance.now() };
    renderSlots();
    selectHotbar(selected);
    syncLoadoutNow(true);
    return true;
  }
  function buildFeedback(text) {
    if (typeof addChatMessage === 'function') addChatMessage({ from: 'system', name: 'Build', color: '#e9b765', text, system: true });
  }
  // A rejected optimistic local placement is removed without debris/shards and
  // without refund side effects: the server never charged this client.
  function applyBuildRejected(msg) {
    S.lastBuildReject = { uid: msg.uid || null, nid: msg.nid || null, reason: msg.reason || 'rejected', at: performance.now() };
    const uid = msg.uid || null;
    const p = BUILD.pieces.find((q) => (uid && q.netUid === uid) || (q.netNid === msg.nid && q.netOwner === S.id));
    if (p) withRemoteApply(() => removePiece(p, { debris: false, stability: false }));
    buildFeedback('Placement rejected: ' + String(msg.reason || 'server said no').replace(/_/g, ' ') + '. No resources were charged.');
    return !!p;
  }
  function applyBuildUpgradeRejected(msg) {
    S.lastUpgradeReject = { uid: msg.uid || null, tier: msg.tier || null, reason: msg.reason || 'rejected', at: performance.now() };
    buildFeedback('Upgrade rejected: ' + String(msg.reason || 'server said no').replace(/_/g, ' ') + '. The piece is unchanged.');
    return true;
  }

  // ---- Base-game prerequisite state handlers ------------------------------
  // Display rename: only the name changes everywhere; ids/tokens/operators/
  // ownership stay keyed by the stable player id.
  function applyPlayerRenamed(msg) {
    if (!msg || !msg.id || typeof msg.name !== 'string') return;
    if (msg.id === S.id) {
      S.name = msg.name; client.name = msg.name; S.hudDirty = true;
      if (typeof onOwnNameChanged === 'function') onOwnNameChanged(msg.name, 'Name updated.', false);
    } else {
      const r = S.players.get(msg.id);
      if (r) {
        r.name = msg.name;
        if (r.avatar && typeof r.avatar.setName === 'function') r.avatar.setName(msg.name);
      }
    }
    renderHud();
  }
  // Torch lit state broadcasts: remote avatars show/hide their flame and feed
  // the torch light pool; the local client adopts an authoritative refusal.
  function applyPlayerTorch(msg) {
    if (!msg || !msg.id) return;
    const lit = msg.lit === true;
    if (msg.id === S.id) {
      if (!lit) {
        if (typeof torchAPI !== 'undefined' && torchAPI && typeof torchAPI.setLit === 'function') torchAPI.setLit(false);
        else if (typeof setTorchLitState === 'function') setTorchLitState(false);
      }
      return;
    }
    const r = S.players.get(msg.id);
    if (r) {
      if (r.display) r.display.torchLit = lit;
      if (r.target) r.target.torchLit = lit;
      if (r.avatar && typeof r.avatar.setTorchLit === 'function') r.avatar.setTorchLit(lit);
    }
  }
  // A deployable placement the server refused: remove the optimistic local
  // record, hand the item back to the local hotbar (the server never charged
  // its profile inventory) and push the corrected loadout.
  function applyDeployRejected(msg) {
    S.lastDeployReject = { uid: msg.uid || null, nid: msg.nid || null, type: msg.type || null, reason: msg.reason || 'rejected', at: performance.now() };
    const uid = msg.uid || null;
    let rec = uid ? findDeployByNet(uid) : null;
    if (!rec && uid) rec = DEPLOY.placed.find((q) => (q.netUid || ownUid('e', q.id)) === uid) || null;
    if (rec) {
      withRemoteApply(() => removeDeployable(rec));
      if (msg.type && ITEMS[msg.type]) addItem(msg.type, 1);
      renderSlots();
      try { selectHotbar(selected); } catch (e) { /* ignore */ }
      syncLoadoutNow(true);
    }
    buildFeedback('Placement rejected: ' + String(msg.reason || 'server said no').replace(/_/g, ' ') + '. Your item was returned.');
    return !!rec;
  }
  function applyDeployPickupRejected(msg) {
    S.lastPickupReject = { uid: msg.uid || null, reason: msg.reason || 'rejected', at: performance.now() };
    // Stage 13 owns the deployable-side diagnostics (`__island.pickup.lastReject`,
    // deployLastReject); this closure-local handler shadows its global name, so
    // forward the rejection explicitly for the debug facade.
    if (typeof window !== 'undefined' && typeof window.applyDeployPickupRejected === 'function') {
      try { window.applyDeployPickupRejected(msg); } catch (e) { /* ignore */ }
    }
    buildFeedback('Pickup rejected: ' + String(msg.reason || 'server said no').replace(/_/g, ' ') + '.');
    return true;
  }
  // The room refused a chest:set / furnace:set because the authoritative player
  // was out of reach or had no line of sight to the container (wall, closed
  // door, window glass or floor slab in between; or the player was dead). The
  // server state never changed: roll this client's optimistic container edit
  // back to the authoritative contents, close the panel (the player can no
  // longer legitimately edit it) and tell them. Nothing is re-sent.
  function applyContainerRejected(msg) {
    if (!msg || !msg.uid) return false;
    S.lastContainerReject = { op: msg.op || null, uid: msg.uid, reason: msg.reason || 'rejected', blocker: msg.blocker || null, at: performance.now() };
    const rec = findDeployByNet(msg.uid);
    if (rec) {
      if (msg.op === 'chest:set' && Array.isArray(msg.items) && (rec.type === 'chest' || rec.type === 'small_chest')) {
        applyChestState(rec, { items: msg.items });
        if (chestOpenRec === rec) closeChest(true);
      } else if (msg.op === 'furnace:set' && msg.state && rec.type === 'furnace') {
        applyFurnaceState(rec, msg.state);
        if (furnaceOpenRec === rec) closeFurnace(true);
      }
    }
    const why = msg.reason === 'too_far' ? 'too far away' : msg.reason === 'occluded' ? 'no clear line of sight' : String(msg.reason || 'server said no').replace(/_/g, ' ');
    buildFeedback('Container access denied: ' + why + '.');
    return !!rec;
  }
  function applyCupboardSet(msg) {
    if (!msg || !msg.uid) return;
    if (typeof applyRemoteCupboardSet === 'function') { try { applyRemoteCupboardSet(msg); } catch (e) { /* ignore */ } }
    const rec = findDeployByNet(msg.uid);
    if (rec && rec.type === 'tool_cupboard') {
      rec.authorized = Array.isArray(msg.authorized) ? msg.authorized.slice() : [];
      if (typeof onCupboardAuthChanged === 'function') { try { onCupboardAuthChanged(rec, msg); } catch (e) { /* ignore */ } }
    }
  }
  function applyBagUpdate(msg) {
    if (!msg || !msg.uid) return;
    if (typeof applyRemoteBagUpdate === 'function') { try { applyRemoteBagUpdate(msg); } catch (e) { /* ignore */ } }
    const rec = findDeployByNet(msg.uid);
    if (rec && rec.type === 'sleeping_bag') {
      if (typeof msg.name === 'string' && msg.name) rec.name = msg.name;
      if (msg.owner) rec.netOwner = msg.owner;
      if (Number.isFinite(Number(msg.cooldownUntil))) rec.cooldownUntil = Number(msg.cooldownUntil);
    }
    applyDeathBagUpdate(msg);
    if (typeof handleBagUpdateUi === 'function') { try { handleBagUpdateUi(msg); } catch (e) { /* ignore */ } }
    S.hudDirty = true;
  }
  function applyBagRejected(msg) {
    S.lastBagReject = { op: msg.op || null, uid: msg.uid || null, reason: msg.reason || 'rejected', at: performance.now() };
    if (typeof handleBagRejected === 'function') { try { handleBagRejected(msg); } catch (e) { /* ignore */ } }
    return true;
  }
  function applyCupboardRejected(msg) {
    S.lastCupboardReject = { op: msg.op || null, uid: msg.uid || null, reason: msg.reason || 'rejected', at: performance.now() };
    if (typeof handleCupboardRejected === 'function') { try { handleCupboardRejected(msg); } catch (e) { /* ignore */ } }
    return true;
  }

  function handleMessage(msg) {
    switch (msg.t) {
      case 'welcome': applyWelcome(msg); break;
      case 'worker:task': applyWorkerTask(msg.task); break;
      case 'player:join':
        if (msg.player && msg.player.id !== S.id) {
          addRosterPlayer(msg.player);
          if (msg.player.ready) applyRemotePlayerState(msg.player);
        }
        break;
      case 'player:state': applyRemotePlayerState(msg.state); break;
      case 'player:renamed': applyPlayerRenamed(msg); break;
      case 'operator:changed': if (msg.id === S.id) { S.operator = msg.operator === true; S.hudDirty = true; } break;
      case 'player:rename:rejected': if (typeof applyRenameRejected === 'function') applyRenameRejected(msg); break;
      case 'player:torch': applyPlayerTorch(msg); break;
      case 'player:respawned': S.respawnPending = false; if (typeof applyServerRespawn === 'function') applyServerRespawn(msg); break;
      case 'player:respawn:rejected': S.respawnPending = false; if (typeof applyRespawnRejected === 'function') applyRespawnRejected(msg); break;
      case 'bags:state': if (typeof setDeathBags === 'function') setDeathBags(msg); break;
      case 'bag:update': applyBagUpdate(msg); break;
      case 'bag:rejected': applyBagRejected(msg); break;
      case 'cupboard:set': applyCupboardSet(msg); break;
      case 'cupboard:rejected': applyCupboardRejected(msg); break;
      case 'player:hit': applyPlayerHit(msg); break;
      case 'player:heal': applyPlayerHeal(msg); break;
      case 'player:fed': applyPlayerFed(msg); break;
      case 'inventory:grant': applyInventoryGrant(msg); break;
      case 'inventory:set': applyInventorySet(msg); break;
      case 'gun:fire': applyRemoteGunShot(msg); break;
      case 'player:leave': removeRosterPlayer(msg.id); break;
      case 'clock':
        if (Number.isFinite(msg.timeOfDay)) timeOfDay = ((msg.timeOfDay % 1) + 1) % 1;
        break;
      case 'chat': addChatMessage(msg); break;
      case 'navmesh': applyNavMeshMessage(msg); break;
      case 'tree:hit': applyTreeHit(msg); break;
      case 'tree:gone': finishTreeGone(findTreeByNetIndex(msg.i)); break;
      case 'tree:respawn': respawnNetworkApply('tree', msg); break;
      case 'log:hit': applyLogHit(msg); break;
      case 'log:gone': finishLogGone(logColliders[msg.i]); break;
      case 'resource:hit': applyResourceHit(msg); break;
      case 'resource:respawn': respawnNetworkApply('node', msg); break;
      case 'hemp:pick': applyRemoteHempPick(msg); break;
      case 'hemp:respawn': respawnNetworkApply('hemp', msg); break;
      case 'resource:spawn': applyCommandResourceSpawn(msg); break;
      case 'tree:spawn': applyCommandTreeSpawn(msg); break;
      case 'hemp:spawn': applyCommandHempSpawn(msg); break;
      case 'noclip': setNoclip(!!msg.enabled); break;
      case 'berry:pick': applyBerryPickMessage(msg); break;
      case 'berry:ripe': applyBerryRipeMessage(msg); break;
      case 'build:add': applyRemoteBuildAdd(msg); break;
      case 'build:remove': applyRemoteBuildRemove(msg.uid); break;
      case 'build:tier': applyRemoteBuildTier(msg); break;
      case 'build:rejected': applyBuildRejected(msg); break;
      case 'build:upgrade:rejected': applyBuildUpgradeRejected(msg); break;
      case 'deploy:rejected': applyDeployRejected(msg); break;
      case 'container:rejected': applyContainerRejected(msg); break;
      case 'deploy:pickup:rejected': applyDeployPickupRejected(msg); break;
      case 'deploy:add': applyRemoteDeployAdd(msg, false); break;
      case 'deploy:remove': applyRemoteDeployRemove(msg.uid); break;
      case 'door:set': {
        if (msg.by === S.id) break;
        const rec = findDeployByNet(msg.uid);
        if (rec && isDoorType(rec.type)) applyDoorOpen(rec, msg.open, false);
        break;
      }
      case 'lock:set': {
        const rec = findDeployByNet(msg.uid);
        if (!rec || !isDoorType(rec.type)) break;
        applyCodeLockState(rec, msg.lock);
        if (codePadOpen && codePadDoorRec === rec && msg.authorizedBy === S.id) closeCodePad(true);
        break;
      }
      case 'lock:zap': {
        const rec = findDeployByNet(msg.uid);
        if (!rec || !isDoorType(rec.type)) break;
        triggerCodeLockZap(rec);
        if (codePadOpen && codePadDoorRec === rec) {
          codePadEntry = '';
          codePadNoticeText = msg.by === S.id ? 'WRONG CODE · -10 HEALTH' : 'WRONG CODE';
          updateCodePadUI(); codePadFlashError();
        }
        if (msg.by === S.id || msg.target === S.id) {
          // The room is authoritative for wrong-code damage. Applying only the
          // health delta keeps local damage/death/respawn UI and roster in sync
          // with what observers already received in the player:state broadcast.
          const target = msg.by === S.id ? S.id : msg.target;
          if (target === S.id) {
            const authoritative = netVital(msg.health, health);
            const delta = health - authoritative;
            if (delta > 0) damagePlayer(delta, 'code_lock');
          }
        }
        break;
      }
      case 'lock:knock': {
        const rec = findDeployByNet(msg.uid);
        if (rec && isDoorType(rec.type) && msg.by !== S.id) knockDoor(rec, true);
        break;
      }
      case 'furnace:set': {
        // Our own edits are already applied locally; ignore their echo so a
        // burst of synchronous edits cannot be rolled back by an older reply.
        if (msg.by === S.id) break;
        const rec = findDeployByNet(msg.uid);
        if (rec && rec.type === 'furnace') applyFurnaceState(rec, msg.state);
        break;
      }
      case 'furnace:update': {
        const rec = findDeployByNet(msg.uid);
        if (!rec || rec.type !== 'furnace') break;
        // Ignore ticks generated from an older edit of ours. A newer set from
        // another player (appliedBy !== S.id) is always authoritative here.
        if (msg.appliedBy === S.id && Number(msg.appliedSeq || 0) < (rec.localEditSeq || 0)) break;
        applyFurnaceState(rec, msg.state);
        break;
      }
      case 'chest:set': {
        // The room echoes every accepted chest write (including our own) in
        // order, so applying all of them keeps every open chest UI converged
        // on the room's latest sanitized item list.
        const rec = findDeployByNet(msg.uid);
        if (rec && (rec.type === 'chest' || rec.type === 'small_chest')) applyChestState(rec, { items: msg.items });
        break;
      }
      case 'drop:add': addRemoteDrop(msg.rec); break;
      case 'drop:update': applyDropUpdate(msg); break;
      case 'drop:remove': applyDropRemove(msg.uid); break;
      case 'c4:armed': c4ApplyArmed(msg); break;
      case 'c4:explode': c4ApplyExploded(msg); break;
      case 'arrow:launch': addRemoteArrow(msg.arrow); break;
      case 'arrow:update': updateRemoteArrowsNetwork(msg); break;
      case 'arrow:stick': removeRemoteArrow(msg.uid); addRemoteDrop(msg.rec, true); break;
      case 'arrow:cancel': removeRemoteArrow(msg.uid); break;
      case 'backpack:add': upsertBackpack(msg.rec); break;
      case 'backpack:set': {
        const bp = backpacks.find((b) => b.uid === msg.uid);
        if (bp) { bp.items = normalizeBackpackItems(msg.items); if (backpackOpenRec === bp) renderBackpackUI(); }
        break;
      }
      case 'backpack:remove': removeBackpack(msg.uid); break;
      default: break;
    }
  }

  function onDisconnect() {
    S.online = false; S.hudDirty = true;
    clearRemotePlayers();
    clearRemoteArrows();
    clearNavMeshPoints();
    renderHud();
  }

  const client = new MultiplayerClient({
    onMessage: (msg) => { try { handleMessage(msg); } catch (e) { console.warn('[multiplayer] message', msg && msg.t, e && e.message); } },
    onStatus: (status, label) => setStatus(status, label),
    onDisconnect,
  });

  // ---- Publish methods used by hooks elsewhere in main.js --------------
  function publishBuildAdd(piece) {
    if (!client.online) return;
    const uid = ownUid('b', piece.id);
    piece.netUid = uid; piece.netNid = piece.id; piece.netOwner = S.id;
    client.op('build:add', { nid: piece.id, d: cleanDescriptor(piece) });
  }
  function publishBuildRemove(piece) {
    if (!client.online) return;
    client.op('build:remove', { uid: piece.netUid || ownUid('b', piece.id) });
  }
  function publishBuildUpgrade(piece, tier) {
    if (!client.online || !piece) return false;
    return client.op('build:upgrade', { uid: piece.netUid || ownUid('b', piece.id), tier });
  }
  function publishDeployAdd(rec) {
    if (!client.online) return;
    const uid = ownUid('e', rec.id);
    rec.netUid = uid; rec.netNid = rec.id; rec.netOwner = S.id;
    let data;
    if (isDoorType(rec.type)) data = { hostNid: rec.hostId, x: rec.x, z: rec.z, base: rec.base, yaw: rec.yaw, open: !!rec.open };
    else if (rec.type === 'ladder') data = { hostNid: rec.hostId, x: rec.x, z: rec.z, base: rec.base, yaw: rec.yaw,
      nx: rec.normal.x, nz: rec.normal.z, tx: rec.tangent.x, tz: rec.tangent.z };
    else if (rec.type === 'chest' || rec.type === 'small_chest') data = { hostNid: rec.hostId, x: rec.x, z: rec.z, base: rec.base, yaw: rec.yaw, supportType: rec.supportType };
    else if (rec.type === 'sleeping_bag' || rec.type === 'tool_cupboard') data = {
      hostNid: rec.hostId != null ? rec.hostId : (rec.supportId != null ? rec.supportId : null),
      x: rec.x, z: rec.z, base: rec.base, yaw: rec.yaw,
      supportType: rec.supportType || (rec.hostId == null ? 'ground' : ''),
    };
    else data = { hostNid: rec.hostId, x: rec.x, z: rec.z, base: rec.base, top: rec.top, yaw: rec.yaw, supportType: rec.supportType };
    client.op('deploy:add', { nid: rec.id, type: rec.type, data,
      ...(rec.type === 'furnace' ? { state: furnaceStateOf(rec) } : {}),
      ...((rec.type === 'chest' || rec.type === 'small_chest') ? { state: chestStateOf(rec) } : {}) });
  }
  function publishDeployRemove(rec) {
    if (!client.online) return;
    client.op('deploy:remove', { uid: rec.netUid || ownUid('e', rec.id) });
  }
  // Server-validated Hammer pickup request (the room removes the record and
  // returns the item through inventory:set only when every check passes).
  function publishDeployPickup(rec) {
    if (!client.online || !rec) return false;
    return client.op('deploy:pickup', { uid: rec.netUid || ownUid('e', rec.id) });
  }
  function publishTorch(lit) {
    if (!client.online) return false;
    return client.op('player:torch', { lit: !!lit });
  }
  function publishCupboardSetSelf(uid, authorized) {
    if (!client.online || !uid) return false;
    return client.op('cupboard:set-self', { uid: String(uid), authorized: !!authorized });
  }
  function publishCupboardClear(uid) {
    if (!client.online || !uid) return false;
    return client.op('cupboard:clear', { uid: String(uid) });
  }
  function publishBagRename(uid, name) {
    if (!client.online || !uid) return false;
    return client.op('bag:rename', { uid: String(uid), name: String(name) });
  }
  function publishBagGive(uid, to) {
    if (!client.online || !uid || !to) return false;
    return client.op('bag:give', { uid: String(uid), to: String(to) });
  }
  function renamePlayer(name) {
    if (!client.online) return false;
    return client.op('player:rename', { name: String(name) });
  }
  // Death-screen respawn request: 'random' = server-authoritative dry beach
  // point (never touches bag cooldowns); 'bag' = owned available sleeping bag.
  function requestPlayerRespawn(kind, bagUid) {
    if (!client.online) return false;
    const payload = { kind: kind === 'bag' ? 'bag' : 'random' };
    if (payload.kind === 'bag' && bagUid) payload.bagUid = String(bagUid);
    // While the server-authoritative respawn is in flight stop streaming the
    // old health-0 death state (it would race the respawn and re-kill us).
    S.respawnPending = true;
    return client.op('player:respawn', payload);
  }
  function publishDoor(door) {
    if (!client.online || !door || !isDoorType(door.type)) return;
    client.op('door:set', { uid: door.netUid || ownUid('e', door.id), open: !!door.open });
  }
  function publishLockPlace(door, side) {
    if (!client.online || !door || !isDoorType(door.type)) return;
    client.op('lock:place', { uid: door.netUid || ownUid('e', door.id), side: side === -1 ? -1 : 1 });
  }
  function publishLockSetCode(door, code) {
    if (!client.online || !door || !isDoorType(door.type)) return;
    client.op('lock:code', { uid: door.netUid || ownUid('e', door.id), code: String(code) });
  }
  function publishLockAuthorize(door, code) {
    if (!client.online || !door || !isDoorType(door.type)) return;
    client.op('lock:authorize', { uid: door.netUid || ownUid('e', door.id), code: String(code) });
  }
  function publishLockUnlock(door) {
    if (!client.online || !door || !isDoorType(door.type)) return;
    client.op('lock:unlock', { uid: door.netUid || ownUid('e', door.id) });
  }
  function publishLockRemove(door) {
    if (!client.online || !door || !isDoorType(door.type)) return;
    client.op('lock:remove', { uid: door.netUid || ownUid('e', door.id) });
  }
  function publishLockKnock(door) {
    if (!client.online || !door || !isDoorType(door.type)) return;
    client.op('lock:knock', { uid: door.netUid || ownUid('e', door.id) });
  }
  function publishFurnace(rec) {
    if (!client.online || !rec || rec.type !== 'furnace') return;
    // Same reach + line-of-sight gate the room applies: never optimistically
    // mutate/stream a furnace write from outside its accessible volume.
    if (typeof containerAccessOk === 'function' && !containerAccessOk(rec)) { enforceOpenContainerAccess(); return; }
    rec.localEditSeq = ++S.furnaceSeq;
    client.op('furnace:set', { uid: rec.netUid || ownUid('e', rec.id), state: furnaceStateOf(rec), seq: rec.localEditSeq });
  }
  function publishChest(rec) {
    if (!client.online || !rec || (rec.type !== 'chest' && rec.type !== 'small_chest')) return false;
    if (typeof containerAccessOk === 'function' && !containerAccessOk(rec)) { enforceOpenContainerAccess(); return false; }
    return client.op('chest:set', { uid: rec.netUid || ownUid('e', rec.id), items: rec.items.map((s) => s ? { id: s.id, count: s.count } : null) });
  }
  function publishDropAdd(rec) {
    if (!client.online || rec.remote) return;
    if (!rec.netUid) rec.netUid = ownUid('d', S.localSeq++);
    rec.netOwner = S.id;
    const msg = serializeDrop(rec);
    delete msg.owner;
    client.op('drop:add', msg);
    rec.lastNetSend = performance.now();
  }
  function publishDropUpdate(rec, force) {
    if (!client.online || !rec || rec.remote || !rec.netUid) return;
    client.op('drop:update', { uid: rec.netUid, pos: rec.mesh.position.toArray(),
      quat: rec.mesh.quaternion.toArray(), sleeping: !!rec.sleeping, detached: !!rec.detached });
    rec.lastNetSend = performance.now(); S.localDropUpdates++;
  }
  function publishDropRemove(rec) {
    if (!client.online || !rec || !rec.netUid) return;
    client.op('drop:remove', { uid: rec.netUid });
  }
  function publishC4Arm(rec, targetKind, targetUid) {
    if (!client.online || !rec || !rec.netUid) return false;
    return client.op('c4:arm', { uid: rec.netUid, targetKind: targetKind || 'ground', targetUid: targetUid || '' });
  }
  function requestRespawn(kind, payload) {
    if (!client.online || !['tree', 'node', 'hemp'].includes(kind)) return false;
    return client.op(kind === 'node' ? 'resource:respawn' : kind + ':respawn', payload);
  }
  function pickBerry(id, index) {
    if (!client.online) return false;
    return client.op('berry:pick', { id: String(id), index: Number(index) });
  }
  function eatBerriesRequest() {
    if (!client.online) return false;
    return client.op('player:eat', { food: 'berries' });
  }
  function sendArrowUpdate(a) {
    client.op('arrow:update', { uid: a.netUid, tip: a.tip.toArray(), vel: a.vel.toArray(), dir: a.dir.toArray(), age: a.age });
    a.lastNetSend = performance.now();
  }
  function publishArrowLaunch(a) {
    if (!client.online) return;
    const seq = S.localSeq++;
    a.netUid = ownUid('a', seq); a.netDropUid = ownUid('d', seq);
    client.op('arrow:launch', { uid: a.netUid, dropUid: a.netDropUid,
      tip: a.tip.toArray(), vel: a.vel.toArray(), dir: a.dir.toArray() });
    a.lastNetSend = performance.now();
  }
  function publishArrowStick(a, rec) {
    if (!client.online) return;
    if (a.netDropUid) rec.netUid = a.netDropUid;
    client.op('arrow:stick', { uid: a.netUid, dropUid: a.netDropUid, rec: serializeDrop(rec) });
  }
  function publishArrowCancel(a) {
    if (!client.online || !a.netUid) return;
    client.op('arrow:cancel', { uid: a.netUid });
  }
  function publishPlayerHit(hit) {
    if (!client.online || !hit || !hit.target || !hit.uid) return false;
    const point = Array.isArray(hit.point) && hit.point.length === 3 ? hit.point.map(Number) : null;
    const dir = Array.isArray(hit.dir) && hit.dir.length === 3 ? hit.dir.map(Number) : null;
    if (!point || !dir || !point.every(Number.isFinite) || !dir.every(Number.isFinite)) return false;
    return client.op('player:hit', {
      target: String(hit.target), zone: hit.zone === 'headshot' ? 'headshot' : 'body',
      uid: String(hit.uid), point, dir,
    });
  }
  function publishGunFire(weapon, seq, blockedAt) {
    if (!client.online) return false;
    const payload = { weapon: String(weapon), seq: Number(seq) || 0 };
    if (Number.isFinite(blockedAt)) payload.blockedAt = Math.max(0, Math.ceil(blockedAt * 100) / 100);
    return client.op('gun:fire', payload);
  }
  function notifyRespawn() {
    if (!client.online) return false;
    return client.op('player:respawn', {});
  }
  function publishDeath(items) {
    if (!client.online) return false;
    const packed = Array.isArray(items) ? items.map((s) => s && s.id && s.count > 0 ? { id: s.id, count: s.count } : null) : [];
    return client.op('player:death', { items: packed });
  }
  function publishBackpackSet(uid, items) {
    if (!client.online || !uid) return false;
    const packed = Array.isArray(items) ? items.map((s) => s && s.id && s.count > 0 ? { id: s.id, count: s.count } : null) : [];
    return client.op('backpack:set', { uid: String(uid), items: packed });
  }
  function playerCanCarryArrow(playerId) {
    if (playerId === S.id) return !playerDead && health > 0;
    const r = S.players.get(playerId);
    return !!(r && r.hasState && r.alive && r.health > 0);
  }
  function isPlayerPresent(playerId) {
    if (playerId === S.id) return true;
    return !!(client.online && S.players.has(playerId));
  }
  function hitPointPayload(point, normal, ray) {
    return {
      point: point ? [point.x, point.y, point.z] : [0, 0, 0],
      normal: normal ? [normal.x, normal.y, normal.z] : [0, 1, 0],
      ray: ray ? [ray.x, ray.y, ray.z] : [0, 0, -1],
    };
  }
  function publishTreeHit(tree, point, normal, ray) {
    if (!client.online) return;
    client.op('tree:hit', { i: tree.netIndex, hit: hitPointPayload(point, normal, ray),
      fallDir: [tree.fallDir.x, tree.fallDir.z] });
  }
  function publishLogHit(c, point, normal, ray) {
    if (!client.online) return;
    client.op('log:hit', { i: c.netIndex, hit: hitPointPayload(point, normal, ray) });
  }
  function publishResourceHit(node, point, ray) {
    if (!client.online) return;
    client.op('resource:hit', { id: node.id, hit: hitPointPayload(point, null, ray) });
  }
  function publishHempPick(bush) {
    if (!client.online || !bush) return false;
    return client.op('hemp:pick', { id: bush.id });
  }
  function startBandageRequest(durationMs) {
    if (!client.online) return false;
    return client.op('player:bandage:start', { durationMs });
  }
  function finishBandageRequest() {
    if (!client.online) return false;
    return client.op('player:bandage:finish', {});
  }
  function cancelBandageRequest() {
    if (!client.online) return false;
    return client.op('player:bandage:cancel', {});
  }
  function publishTreeGone(tree) {
    if (!client.online || !tree || tree.netIndex == null) return;
    client.op('tree:gone', { i: tree.netIndex });
  }
  function publishLogGone(c) {
    if (!client.online || !c || c.netIndex == null) return;
    client.op('log:gone', { i: c.netIndex });
  }
  function setClock(t) { if (client.online) client.op('clock:set', { timeOfDay: t }); }
  // Compact conservative circle approximation of a static scene collider for
  // the server's map-scale /walkto obstacle overlay. Trees/resources/furnace
  // type-0 are already circles. Fallen logs (t2), boulders (t3) and the original
  // cabin boxes (t4) are reduced to a bounding circle around their real XZ
  // footprint so the server needs no THREE geometry to avoid them.
  function navObstacleTriple(c) {
    if (!c) return null;
    if (c.navExclude) return null; // step-over pebbles / tiny rubble support feet, not walls
    if (c.t === 2 && c.alive === false) return null;
    if (c.t !== 0 && c.t !== 2 && c.t !== 3 && c.t !== 4) return null;
    if (c.t === 4 && !(S.navBaseColliders && S.navBaseColliders.has(c))) return null;
    const cached = S.navCircleCache.get(c); if (cached !== undefined) return cached;
    let x = Number(c.x), z = Number(c.z), r = 0;
    if (c.t === 0) r = Number(c.r) || 0;
    else if (c.t === 2 || c.t === 3) {
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      const pts = [];
      const take = (p) => { if (!p) return; const px = Number(p[0]), pz = Number(p[1]); if (!Number.isFinite(px) || !Number.isFinite(pz)) return; pts.push([px, pz]); if (px < minX) minX = px; if (px > maxX) maxX = px; if (pz < minZ) minZ = pz; if (pz > maxZ) maxZ = pz; };
      if (c.t === 2) { for (const p of c.poly || []) take(p); }
      else { for (const lv of c.levels || []) for (const p of lv.poly || []) take(p); }
      if (minX < maxX) { x = (minX + maxX) / 2; z = (minZ + maxZ) / 2; for (const p of pts) { const rr = Math.hypot(p[0] - x, p[1] - z); if (rr > r) r = rr; } }
    } else if (c.t === 4) r = Math.hypot(Number(c.hx) || 0, Number(c.hz) || 0);
    let out = null;
    if ([x, z, r].every(Number.isFinite) && r > 0) {
      out = [Math.round(x * 10), Math.round(z * 10), Math.ceil(r * 100)];
      if (!Number.isFinite(out[0]) || !Number.isFinite(out[1]) || out[2] <= 0 || out[2] > 6000 || Math.abs(out[0]) > 50000 || Math.abs(out[1]) > 50000) out = null;
    }
    S.navCircleCache.set(c, out); return out;
  }
  // Rebuild the compact triples/flat/hash ONLY when the collider list changed
  // (add/remove hooks mark S.navDirty) or /walkto explicitly forces it. The
  // 0.5 s periodic check now just reads the cached signature and returns — no
  // full collider walk, no array rebuild, no whole-list hash while idle.
  function rebuildNavCatalogNow() {
    const t0 = performance.now();
    const circles = [];
    for (const c of colliders) { const triple = navObstacleTriple(c); if (triple) circles.push(triple); }
    const flat = new Array(circles.length * 3);
    let k = 0;
    for (const t of circles) { flat[k++] = t[0]; flat[k++] = t[1]; flat[k++] = t[2]; }
    let hash = 2166136261;
    for (let i = 0; i < flat.length; i++) { hash ^= flat[i] | 0; hash = Math.imul(hash, 16777619); }
    const sig = flat.length + ':' + (hash >>> 0);
    S.navCircles = circles; S.navFlat = flat; S.navCatalogSig = sig;
    S.navDirty = false;
    const ms = performance.now() - t0;
    const st = S.navStats; st.rebuilds++; st.lastRebuildMs = ms; st.lastTotal = circles.length;
    return sig;
  }
  function syncNavObstaclesNow(force) {
    if (!client.online || !S.online) return null;
    const t0 = performance.now(), st = S.navStats;
    st.calls++;
    let sig;
    if (S.navDirty || force === true || S.navCatalogSig === null) sig = rebuildNavCatalogNow();
    else { st.skipped++; sig = S.navCatalogSig; }
    const ms = performance.now() - t0; st.lastMs = ms; st.totalMs += ms; if (ms > st.maxMs) st.maxMs = ms;
    if (sig === S.navSyncSig) return S.navSyncLast;
    const circles = S.navCircles, flat = S.navFlat;
    const seq = ++S.navSyncSeq, parts = Math.max(1, Math.ceil(circles.length / 3000));
    for (let part = 0; part < parts; part++) {
      client.op('nav:obstacles', { v: 1, seq, total: circles.length, parts, part, circles: flat.slice(part * 9000, (part + 1) * 9000) });
    }
    S.navSyncSig = sig; S.navSyncCount++; st.sends++; st.lastSig = sig;
    S.navSyncLast = { seq, total: circles.length, parts, sig, at: performance.now() };
    return S.navSyncLast;
  }
  // Slice D.5: bots explore beyond whatever was rendered near the operator's
  // aim point. The client already holds the whole deterministic island scene,
  // so stream the real rows around each living bot (72 m radius, re-sent only
  // after a 16 m move or 15 s) as WORLD truth. The server owns admission and
  // bots still learn only via their own perception/callouts.
  const SCENERY_SYNC_RADIUS = 72;
  const SCENERY_SYNC_INTERVAL = 2.0;
  const SCENERY_SYNC_MOVE = 16;
  const SCENERY_SYNC_REFRESH_MS = 15000;
  const SCENERY_SYNC_LIMITS = { trees: 500, resources: 160, hemp: 160, berries: 120 };
  function sceneryRowsAround(x, z) {
    const r2 = SCENERY_SYNC_RADIUS * SCENERY_SYNC_RADIUS;
    const near = (ox, oz) => { const dx = ox - x, dz = oz - z; return dx * dx + dz * dz <= r2; };
    const out = { resources: [], trees: [], hemp: [], berries: [] };
    for (const n of resourceNodes || []) {
      if (!n || n.alive === false || !near(n.x, n.z)) continue;
      out.resources.push({ id: n.id, type: n.type, x: n.x, y: n.y, z: n.z, radius: n.radius, scale: n.scale });
    }
    for (const t of trees || []) {
      if (!t || t.state !== 'alive' || t.netIndex == null || !t.base || !near(t.base.x, t.base.z)) continue;
      out.trees.push({ index: t.netIndex, x: t.base.x, y: t.base.y, z: t.base.z, radius: t.col && t.col.r || 1, species: t.sp });
    }
    for (const b of (typeof hempBushes !== 'undefined' ? hempBushes : []) || []) {
      if (!b || b.alive === false || !near(b.x, b.z)) continue;
      out.hemp.push({ id: b.id, x: b.x, y: b.y, z: b.z, radius: b.radius, scale: b.scale, yaw: b.yaw, variant: b.variant });
    }
    for (const b of (typeof berryBushes !== 'undefined' ? berryBushes : []) || []) {
      if (!b || !b.entry || !near(b.entry.x, b.entry.z)) continue;
      const e = b.entry;
      out.berries.push({ id: b.id, x: e.x, y: e.y, z: e.z, radius: 0.55 * (e.scale || 1), scale: e.scale || 1, yaw: e.yaw || 0 });
    }
    for (const k of Object.keys(out)) if (out[k].length > SCENERY_SYNC_LIMITS[k]) out[k].length = SCENERY_SYNC_LIMITS[k];
    return out;
  }
  function syncBotSceneryNow(force = false) {
    if (!client.online || !S.online) return 0;
    const now = performance.now();
    let sent = 0;
    for (const r of S.players.values()) {
      if (!r || !r.isBot || !r.alive || !r.hasState) continue;
      const p = r.target || r.display;
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.z)) continue;
      const last = S.sceneryLast.get(r.id);
      if (!force && last && now - last.at < SCENERY_SYNC_REFRESH_MS && Math.hypot(p.x - last.x, p.z - last.z) < SCENERY_SYNC_MOVE) continue;
      const rows = sceneryRowsAround(p.x, p.z);
      const ok = client.op('scenery:sync', { botId: r.id, radius: SCENERY_SYNC_RADIUS, ...rows });
      if (ok === false) continue;
      S.sceneryLast.set(r.id, { x: +p.x.toFixed(2), z: +p.z.toFixed(2), at: now });
      sent++;
      S.sceneryStats.rows += rows.trees.length + rows.resources.length + rows.hemp.length + rows.berries.length;
    }
    if (sent) { S.sceneryStats.syncs += sent; S.sceneryStats.lastAt = Date.now(); }
    return sent;
  }

  function sendChat(text) {
    if (!client.online) return false;
    const raw = String(text == null ? '' : text).slice(0, CHAT_CLIENT_MAX);
    const payload = { text: raw };
    // /spawnbot needs a real world-space look-ray hit. screenToGround's normal
    // build-aim fallback would invent a point when looking at the sky, so use
    // strict mode: no hit simply sends no target and the server explains why.
    if (/^\/(?:spawnbot|team_create|spawnnode|spawntree|spawnhemp|tactics|basegen|base|mission|campaign|walkto|buildrequest|groupbuild|teambuild|buildstatus|explore)(?:\s|$)/i.test(raw.trim())) {
      // /walkto aims at the surface really under the crosshair (real building
      // meshes first: a ground-floor slab inside a roofed hut, a stair tread,
      // or open ground); the other commands keep the strict height-field hit.
      const hit = /^\/walkto(?:\s|$)/i.test(raw.trim()) && typeof screenToWalkSurface === 'function'
        ? screenToWalkSurface(window.innerWidth / 2, window.innerHeight / 2)
        : screenToGround(window.innerWidth / 2, window.innerHeight / 2, { strict: true });
      if (hit) payload.target = [+hit.x.toFixed(4), +hit.y.toFixed(4), +hit.z.toFixed(4)];
    }
    if (/^\/(?:work|buildrequest|groupbuild|teambuild|buildstatus|explore)(?:\s|$)/i.test(raw.trim())) {
      const hit = screenToGround(window.innerWidth / 2, window.innerHeight / 2, { strict: true });
      if (hit) {
        payload.target = [+hit.x.toFixed(4), +hit.y.toFixed(4), +hit.z.toFixed(4)];
        const buildRequestScene = /^\/(?:buildrequest|groupbuild|teambuild|buildstatus|explore)(?:\s|$)/i.test(raw.trim());
        // Build requests carry a wide provisioned world-truth window around
        // the aimed site (the owner's bases can sit far from ore/hemp), so
        // crews can plan batched trips to the nearest real sources instead of
        // wandering blindly for a quarter of an hour before the first wall.
        const resourceRadius = buildRequestScene ? 180 : 22, treeRadius = buildRequestScene ? 180 : 42;
        // The rendered deterministic scenery is the catalog source for a
        // construction request/status refresh. Only nearby physical identities/
        // locations are sent; the server validates/registers them and owns all
        // resulting state.
        const resources = resourceNodes.filter((n) => n.alive && Math.hypot(n.x - hit.x, n.z - hit.z) <= resourceRadius)
          .sort((a, b) => Math.hypot(a.x - hit.x, a.z - hit.z) - Math.hypot(b.x - hit.x, b.z - hit.z)).slice(0, buildRequestScene ? 128 : 24)
          .map((n) => ({ id: n.id, type: n.type, x: n.x, y: n.y, z: n.z, radius: n.radius, scale: n.scale }));
        const nearbyTrees = trees.filter((t) => t.state === 'alive' && Math.hypot(t.base.x - hit.x, t.base.z - hit.z) <= treeRadius)
          .sort((a, b) => Math.hypot(a.base.x - hit.x, a.base.z - hit.z) - Math.hypot(b.base.x - hit.x, b.base.z - hit.z)).slice(0, buildRequestScene ? 160 : 64)
          .map((t) => ({ index: t.netIndex, x: t.base.x, y: t.base.y, z: t.base.z, radius: t.col.r, species: t.sp }));
        // Hemp bushes are the real cloth source for Sleeping Bag / Torch
        // crafting in the retrofitted Slice B builder bootstrap (30 cloth).
        const nearbyHemp = (typeof hempBushes !== 'undefined' ? hempBushes : [])
          .filter((b) => b && b.alive !== false && Math.hypot(b.x - hit.x, b.z - hit.z) <= treeRadius)
          .sort((a, b) => Math.hypot(a.x - hit.x, a.z - hit.z) - Math.hypot(b.x - hit.x, b.z - hit.z)).slice(0, buildRequestScene ? 64 : 16)
          .map((b) => ({ id: b.id, x: b.x, y: b.y, z: b.z, radius: b.radius, scale: b.scale, yaw: b.yaw, variant: b.variant }));
        // Slice C: berry bushes are nearby rendered deterministic scenery too.
        // Only identity/position is registered as WORLD truth (not a bot
        // source list); bots must perceive a bush and remember it themselves.
        const nearbyBerries = (typeof berryBushes !== 'undefined' ? berryBushes : [])
          .filter((b) => b && b.entry && Math.hypot(b.entry.x - hit.x, b.entry.z - hit.z) <= treeRadius)
          .sort((a, b) => Math.hypot(a.entry.x - hit.x, a.entry.z - hit.z) - Math.hypot(b.entry.x - hit.x, b.entry.z - hit.z)).slice(0, buildRequestScene ? 64 : 16)
          .map((b) => ({ id: b.id, x: b.entry.x, y: b.entry.y, z: b.entry.z, radius: 0.55 * (b.entry.scale || 1), scale: b.entry.scale || 1, yaw: b.entry.yaw || 0 }));
        payload.scene = { resources, trees: nearbyTrees, hemp: nearbyHemp, berries: nearbyBerries };
      }
    }
    // /walkto ships the current compact static collision catalog first (same
    // ordered WebSocket: all chunks arrive before chat:send). The server's
    // planner then avoids trees, ore/resource rocks, logs, boulders and cabin
    // boxes; dynamic constructed bases/doors are a later navigation slice.
    if (/^\/walkto(?:\s|$)/i.test(raw.trim())) syncNavObstaclesNow(true);
    return client.op('chat:send', payload);
  }

  function sendPlayerStateNow() {
    if (!client.online) return;
    if (S.respawnPending && playerDead) return;
    const speed = Math.hypot(vel.x, vel.z);
    client.op('player:state', { state: {
      x: pos.x, y: pos.y, z: pos.z, yaw, headYaw, pitch,
      moving: speed > 0.15, sprinting: !!playerSprinting, onGround, speed: +speed.toFixed(3),
      tool: vmId || '',
      torchLit: vmId === 'torch' && typeof torchAPI !== 'undefined' && !!torchAPI && torchAPI.lit === true,
      swing: swingT >= 0 && swingTool ? { tool: swingTool, t: +THREE.MathUtils.clamp(swingT, 0, 1).toFixed(3) } : null,
      bow: vmId === 'bow' ? { drawing: !!BOW.drawing, ready: !!BOW.ready, drawT: +BOW.drawT.toFixed(3) } : null,
      vx: +vel.x.toFixed(3), vz: +vel.z.toFixed(3),
      crouching: !!playerCrouching, crouchBlend: +(typeof playerCrouchBlend === 'number' ? playerCrouchBlend : 0).toFixed(3),
      anim: (() => {
        if (typeof opCurrentCarryAction !== 'function') return null;
        const a = opCurrentCarryAction(0);
        return a ? { action: a.name, t: +Math.max(0, Math.min(1, a.t)).toFixed(3), weight: 1 } : null;
      })(),
      equipment: (typeof operatorEquipmentSnapshot === 'function') ? operatorEquipmentSnapshot() : {},
      health: Math.round(health * 10) / 10, hunger: Math.round(hunger * 10) / 10, water: Math.round(waterLevel * 10) / 10,
      alive: !playerDead,
    } });
    S.lastSendAt = performance.now();
  }

  function update(dt) {
    // Player transform + pose stream (20 Hz).
    if (client.online) {
      S.stateTimer -= dt;
      if (S.stateTimer <= 0) {
        S.stateTimer = 0.05;
        sendPlayerStateNow();
      }
      // Pick up every inventory/hotbar/magazine/bow change made anywhere in
      // the client code without needing a hook at each mutation site.
      S.loadoutTimer -= dt;
      if (S.loadoutTimer <= 0) { S.loadoutTimer = 0.1; syncLoadoutNow(false); }
      // Dynamic scenery collision feed: first check shortly after welcome and
      // twice a second thereafter. The hash comparison is cheap; messages go
      // out only when a real collider footprint was added/changed/removed.
      S.navSyncTimer -= dt;
      if (S.navSyncTimer <= 0) { S.navSyncTimer = 0.5; syncNavObstaclesNow(); }
      // Bot-centred world-truth scenery stream (Slice D.5).
      S.sceneryTimer -= dt;
      if (S.sceneryTimer <= 0) { S.sceneryTimer = SCENERY_SYNC_INTERVAL; syncBotSceneryNow(false); }
      const now = performance.now();
      for (const rec of dropped) {
        if (rec.remote || rec.sleeping || !rec.netUid) continue;
        if (now - (rec.lastNetSend || 0) >= 50) publishDropUpdate(rec, false);
      }
      // Do not stream projectile transforms: the room simulates flight,
      // broadcasts arrow:update and decides every player hit itself.
    }
    updateRemoteDrops(dt);
    updateRemotePlayers(dt);
    updateEmbeddedDrops();
    updateRemoteArrows(dt);
    S.hudTimer -= dt;
    if (S.hudDirty || S.hudTimer <= 0) renderHud();
  }

  // Collider add/remove hooks (stage 04) only flip this cheap dirty flag. The
  // next periodic check then rebuilds once; unchanged ticks do zero work.
  window.__dustNavColliderChanged = () => { S.navDirty = true; };

  return {
    start() { client.start(); },
    navObstacleTriple,
    get online() { return client.online; },
    get id() { return S.id; },
    get name() { return S.name; },
    get color() { return S.color; },
    get operator() { return S.operator === true; },
    get room() { return S.room; },
    get playerToken() { return client.playerToken; },
    get status() { return client.status; },
    get playerCount() { return (client.online ? 1 : 0) + S.players.size; },
    get remotePlayers() {
      return [...S.players.values()].map((r) => ({
        id: r.id, name: r.name, color: r.color, ready: r.hasState,
        x: r.display ? r.display.x : 0, y: r.display ? r.display.y : 0, z: r.display ? r.display.z : 0,
        yaw: r.display ? r.display.yaw : 0, model: r.avatar.root, avatar: r.avatar, animation: r.avatar.root.userData.animation,
        operator: !!r.avatar.isOperatorAvatar, equipment: r.avatar.isOperatorAvatar ? r.avatar.equipment : null,
        target: r.target, health: r.health, hunger: r.hunger, water: r.water, alive: r.alive,
        torchLit: !!(r.display && r.display.torchLit), tool: r.display ? r.display.tool : (r.target ? r.target.tool : ''),
        diedAt: r.diedAt, corpseSpawned: r.corpseSpawned, avatarVisible: r.avatar.root.visible,
        isBot: r.isBot, botId: r.botId, teamId: r.teamId,
      }));
    },
    get remoteArrows() { return [...S.remoteArrows.values()]; },
    get botTasks() { return [...S.tasks.values()].map((t) => JSON.parse(JSON.stringify(t))); },
    get scenerySync() { return { ...S.sceneryStats, radius: SCENERY_SYNC_RADIUS, bots: [...S.sceneryLast.entries()].map(([id, v]) => ({ id, ...v })), totals: { trees: trees.length, resources: resourceNodes.length, hemp: (typeof hempBushes !== 'undefined' ? hempBushes.length : 0), berries: (typeof berryBushes !== 'undefined' ? berryBushes.length : 0) } }; },
    get stats() { return { localDropUpdates: S.localDropUpdates, lastContainerReject: S.lastContainerReject || null, lastSendAt: S.lastSendAt, status: client.status, navSync: S.navSyncLast ? { ...S.navSyncLast } : null, navSyncCount: S.navSyncCount, navSyncStats: { ...S.navStats, dirty: !!S.navDirty, catalogSig: S.navCatalogSig, colliders: colliders.length }, lastBuildReject: S.lastBuildReject || null, lastUpgradeReject: S.lastUpgradeReject || null, lastDeployReject: S.lastDeployReject || null, lastPickupReject: S.lastPickupReject || null, lastBagReject: S.lastBagReject || null, lastCupboardReject: S.lastCupboardReject || null, lastInventorySet: S.lastInventorySet || null, lastBuildTierEvent: lastBuildTierEvent ? { ...lastBuildTierEvent } : null }; },
    get chat() { return { open: chatOpen, messages: chatMessages.map((m) => ({ ...m })), input: chatInputEl ? chatInputEl.value : '' }; },
    client,
    update,
    syncNow: sendPlayerStateNow,
    syncLoadoutNow,
    syncBotSceneryNow,
    publishPlayerHit, publishGunFire, notifyRespawn, publishDeath, publishBackpackSet,
    playerCanCarryArrow, isPlayerPresent, capturePlayerEmbed,
    publishBuildAdd, publishBuildRemove, publishBuildUpgrade, publishDeployAdd, publishDeployRemove, publishDoor, publishFurnace, publishChest,
    publishDeployPickup, publishTorch, publishCupboardSetSelf, publishCupboardClear, publishBagRename, publishBagGive, requestPlayerRespawn, rename: renamePlayer,
    publishLockPlace, publishLockSetCode, publishLockAuthorize, publishLockUnlock, publishLockRemove, publishLockKnock,
    publishDropAdd, publishDropUpdate, publishDropRemove,
    armC4: publishC4Arm,
    requestRespawn,
    pickBerry,
    eatBerries: eatBerriesRequest,
    publishArrowLaunch, publishArrowStick, publishArrowCancel,
    hitTree: publishTreeHit, hitLog: publishLogHit, hitResource: publishResourceHit, pickHemp: publishHempPick, setClock,
    startBandage: startBandageRequest, finishBandage: finishBandageRequest, cancelBandage: cancelBandageRequest,
    treeGone: publishTreeGone, logGone: publishLogGone,
    sendChat, openChat, closeChat, sendChatMessage,
  };
}

// Deferred client initialization: all stages are now loaded, so hotbar setup
// can call build-mode helpers declared in later-downloaded stages.
selectHotbar(0);

MP = createGameMultiplayer();
MP.start();

// Run the first frame before exposing the diagnostic facade: probes wait for
// window.__island, and that guarantees the aim/build/ghost systems have
// already updated once even on slow headless software-rendered startup.
if (DUST_QUALITY.lowEnd) applyLowEndMaterialDowngrade();
animate();

// Debug hook for browser console inspection.
window.__island = { scene, camera, renderer, terrain, water, sampleTerrain, groundAt, playerGroundAt, cabin, floorRegions, addItem, items: ITEMS, itemModels: ITEM_MODELS, player: { pos, vel }, keys, get walkSpeed() { return WALK_SPEED; }, get runSpeed() { return RUN_SPEED; }, get airMove() { return AIR_MOVE; }, get airControl() { return AIR_CONTROL; }, get jumpVelocity() { return JUMP_VELOCITY; }, get jumpHeight() { return JUMP_HEIGHT; }, get wallTopMargin() { return WALL_TOP_MARGIN; }, setYaw: (v) => { yaw = v; headYaw = v; }, setPitch: (v) => { pitch = v; }, get yaw() { return yaw; }, get headYaw() { return headYaw; }, get altHeld() { return altHeld; }, get optionsOpen() { return optionsOpen; }, get started() { return started; }, warp: (x, z) => { pos.set(x, groundAt(x, z), z); vel.set(0, 0, 0); onGround = true; }, tick: updatePlayer, get onGround() { return onGround; }, get landPause() { return landPause; }, colliderCount: colliders.length, colliders, treeCount, trees, CHOP_HITS, TREE_WOOD_PER_HIT, RESOURCE_NODE_HITS, resourceNodes, resourceTypes: RESOURCE_TYPES, get sparkStats() { return { ...SPARK_STATS, active: sparks.length }; }, get swingState() { const pose = swingT >= 0 && swingTool && SWING_ANIM[swingTool] ? swingPose(swingTool, THREE.MathUtils.clamp(swingT, 0, 1)) : null; return { t: swingT, tool: swingTool, cooldown: swingCooldown, primaryHeld, pose }; }, swing: startSwing, pickaxeHit, chopHit, get swingCfg() { return Object.fromEntries(Object.entries(SWING_CFG).map(([k, v]) => [k, { ...v }])); }, rules: globalThis.DustRules, swingPoseAt: (tool, u) => swingPose(tool, u), get swingAnimKeys() { return SWING_ANIM; }, get swinging() { return swingT >= 0; }, get vm() { return vmId; }, get vmGroup() { return vmGroup; }, get vmBowRest() { return { p: VM_BOW_REST.p.slice(), r: VM_BOW_REST.r.slice() }; }, get vmBowAim() { return { p: VM_BOW_AIM.p.slice(), r: VM_BOW_AIM.r.slice() }; }, get vmSway() { return { phase: VM_SWAY.phase, blend: VM_SWAY.blend, sprintMix: VM_SWAY.sprintMix, rate: VM_SWAY.rate, offset: { ...VM_SWAY.offset } }; }, get sprintingNow() { return playerSprinting; }, get bow() { return { drawTime: BOW.drawTime, chambered: BOW.chambered, magazineSize: BOW.magazineSize, drawing: BOW.drawing, drawT: BOW.drawT, drawProgress: BOW.drawing ? BOW.drawT / BOW.drawTime : 0, ready: BOW.ready, rmbHeld: BOW.rmbHeld, shots: BOW.shots, ammo: countArrows(), returnT: BOW.returnT, returnTime: BOW.returnTime }; }, get bowArrowView() { return vmBowArrow; }, get bowTipNdc() { return bowTipNdcNow(); }, get arrowProjectiles() { return flyingArrows; }, get arrowSpeed() { return ARROW_SPEED; }, bowStart: startBowDraw, bowRelease: releaseBowDraw, bowFire: tryFireBow, get vmLookSway() { return { yawVel: VM_LOOK.yawVel, pitchVel: VM_LOOK.pitchVel, rawYawVel: VM_LOOK.rawYawVel, rawPitchVel: VM_LOOK.rawPitchVel, targetX: VM_LOOK.targetX, targetY: VM_LOOK.targetY, x: VM_LOOK.x, y: VM_LOOK.y, maxX: VM_LOOK.maxX, maxY: VM_LOOK.maxY, ref: VM_LOOK.ref, velTau: VM_LOOK.velTau, offsetTau: VM_LOOK.offsetTau }; }, treeDebug, treePositions, treeBillboards, get treeSpCounts() { return SPECIES.map((s) => s.trees.length); }, species: SPECIES.map((s) => ({ id: s.id, trunkColor: s.trunkColor, canopyColor: s.canopyColor })), boulderCount, boulderPositions, logCount, branchCount, logPositions, branchPositions, woodDiag, setDayTime: (t) => { timeOfDay = ((t % 1) + 1) % 1; if (MP && MP.online) MP.setClock(timeOfDay); }, dayLength: DAY_LENGTH, get daytime() { return typeof DustDayCycle !== 'undefined' ? DustDayCycle.isDaytime(timeOfDay) : timeOfDay < 0.5; }, get timeOfDay() { return timeOfDay; }, chat: { get open() { return chatOpen; }, get messages() { return chatMessages; }, get input() { return chatInputEl.value; }, openChat, closeChat, sendChatMessage }, inventory: { slots: inv, dropped, defaults: () => makeDefaultInventory(), get open() { return invOpen; }, get selected() { return selected; }, get target() { return target; }, toggle: toggleInventory, selectHotbar, throwItem, tryPickup, setLocked: (v) => { locked = v; syncOverlay(); } }, build: buildAPI, deploy: deployAPI, furnace: deployAPI, foliage: foliageAPI, treeModels: treeModelAPI, buildModels: buildModelsAPI, shortGrass: shortGrassAPI, grass: shortGrassAPI, multiplayer: MP, damagePlayer, respawnPlayer, get vitals() { return vitalsSnapshot(); }, get bloodStats() { return { ...BLOOD_STATS, active: bloodDrops.length, config: BLOOD_CONFIG }; }, get arrowHitStats() { return { ...ARROW_HIT_STATS }; }, spawnBloodSplatter, get billboardDist() { return BILLBOARD_DIST; }, backpacks: backpackAPI, corpses: corpseAPI, buildingShards: buildingShardsAPI, guns: gunAPI, GUN_VIEW_POSES, gunViewCamera, gunViewScene, get vmGunPose() { return isGunViewId(vmId) ? { id: vmId, reference: GUN_VIEW_POSES[vmId].reference, rest: GUN_VIEW_POSES[vmId].rest, position: vmGroup.position.toArray(), rotation: vmGroup.rotation.toArray().slice(0, 3), quaternion: vmGroup.quaternion.toArray(), groupScale: vmGroup.scale.toArray(), modelScale: GUN_VIEW_POSES[vmId].scale, cameraFov: gunViewCamera.fov, overlayPass: vmGroup.parent === gunViewCamera, children: vmMesh ? vmMesh.children.length : 0 } : null; } };

window.__island.upgrade = upgradeAPI;
window.__island.quality = DUST_QUALITY;
if (typeof operatorPublicAPI === 'function') window.__island.operator = operatorPublicAPI();
Object.defineProperties(window.__island.player, {
  crouching: { enumerable: true, get() { return playerCrouching; } },
  crouchBlend: { enumerable: true, get() { return playerCrouchBlend; } },
});
Object.defineProperty(window.__island, 'thirdPerson', {
  enumerable: true, get() { return OP_THIRD_PERSON; }, set(v) { setOperatorThirdPerson(!!v); },
});
Object.defineProperty(window.__island, 'viewmodelLighting', {
  enumerable: true,
  get() {
    const r = 1 - (1 - VIEWMODEL_NIGHT_TINT.r) * worldNightAmount;
    const g = 1 - (1 - VIEWMODEL_NIGHT_TINT.g) * worldNightAmount;
    const b = 1 - (1 - VIEWMODEL_NIGHT_TINT.b) * worldNightAmount;
    return { nightAmount: worldNightAmount, tint: { ...VIEWMODEL_NIGHT_TINT }, effectiveRGB: [r, g, b], weapon: vmId,
      overlayStudio: vmGroup.parent === gunViewCamera, lights: { hemi: hemi.intensity, sun: sun.intensity, moon: moonLight.intensity } };
  },
});

// Landmark rock formation placement API (stage 05a). Nothing is placed on the
// island at startup; the owner-trial / future map pass spawns and removes them
// through this handle, which wires meshes, collision chunks and nav obstacles.
window.__island.rockFormations = rockFormationsAPI;

// Crafting menu/timed queue diagnostics and automation hooks (stage 08a).
window.__island.crafting = craftAPI;
window.__island.bandage = bandageAPI;
window.__island.c4 = c4API;
window.__island.respawn = respawnAPI;
window.__island.berries = berryAPI;
window.__island.berriesFood = berryFoodAPI;
window.__island.survival = survivalAPI;
window.__island.commands = commandAPI;
// Base-game prerequisite debug surfaces (sleeping bags, Tool Cupboard,
// torch, death list, rename) — live getters/actions for browser probes.
window.__island.deathUI = deathUIAPI;
window.__island.renameUI = renameUIAPI;
if (typeof torchAPI !== 'undefined') window.__island.torch = torchAPI;
if (typeof bagAPI !== 'undefined') window.__island.bags = bagAPI;
if (typeof cupboardAPI !== 'undefined') window.__island.cupboards = cupboardAPI;
if (typeof deployExtrasAPI !== 'undefined') window.__island.deployExtras = deployExtrasAPI;
if (typeof hammerPickupAPI !== 'undefined') window.__island.pickup = hammerPickupAPI;
window.__island.rockHit = typeof rockHit === 'function' ? rockHit : undefined;
window.__island.operatorState = () => ({ operator: S.operator === true, id: S.id, name: S.name });
Object.defineProperty(window.__island, 'hemp', {
  enumerable: true,
  get() { return { bushes: hempBushes, reward: HEMP_REWARD, get target() { return targetHemp ? targetHemp.id : null; }, pick: (id) => { const b = hempBushes.find((n) => n.id === id); targetHemp = b || null; return tryPickupHemp(); } }; },
});

// Escape-menu mouse sensitivity, readable and writable for diagnostics and
// browser probes. The actual look handler lives in stage 06.
Object.defineProperty(window.__island, 'mouseSensitivity', {
  enumerable: true,
  get() { return mouseSensitivity; },
  set(value) { applyMouseSensitivity(value); },
});

// Low-end world-material pass: once every static stage has built its objects,
// replace the expensive PBR (MeshStandard/Physical) materials on the world
// scene with the equivalent MeshLambertMaterial, preserving colour, textures,
// vertex colours, transparency and the custom LOD/fog shader hooks. This drops
// the GGX specular/roughness machinery from the full-screen terrain, trees,
// foliage, water and scenery while keeping their exact geometry and textures.
// The held viewmodel subtree (camera child vmGroup) and the separate gun
// overlay scene keep their authored materials; dynamically created pieces
// after boot also keep their original materials.
function applyLowEndMaterialDowngrade() {
  if (!DUST_QUALITY.lowEnd || !scene) return;
  const cache = new Map();
  let replaced = 0, kept = 0;
  const downgrade = (oldMat) => {
    if (!oldMat || !oldMat.isMeshStandardMaterial) return oldMat;
    if (cache.has(oldMat)) return cache.get(oldMat);
    const isWater = oldMat === waterMat;
    const props = {
      name: oldMat.name || '',
      color: oldMat.color ? oldMat.color.clone() : 0xffffff,
      map: oldMat.map || null,
      alphaMap: oldMat.alphaMap || null,
      vertexColors: !!oldMat.vertexColors,
      side: oldMat.side,
      transparent: isWater ? false : !!oldMat.transparent,
      opacity: isWater ? 1 : oldMat.opacity,
      alphaTest: oldMat.alphaTest || 0,
      depthTest: oldMat.depthTest !== false,
      depthWrite: isWater ? true : oldMat.depthWrite !== false,
      blending: oldMat.blending,
      blendSrc: oldMat.blendSrc,
      blendDst: oldMat.blendDst,
      premultipliedAlpha: oldMat.premultipliedAlpha,
      fog: oldMat.fog !== false,
      toneMapped: oldMat.toneMapped !== false,
      flatShading: !!oldMat.flatShading,
      polygonOffset: !!oldMat.polygonOffset,
      polygonOffsetFactor: oldMat.polygonOffsetFactor || 0,
      polygonOffsetUnits: oldMat.polygonOffsetUnits || 0,
    };
    if (oldMat.emissive) {
      props.emissive = oldMat.emissive.clone();
      props.emissiveIntensity = oldMat.emissiveIntensity;
      props.emissiveMap = oldMat.emissiveMap || null;
    }
    const mat = new THREE.MeshLambertMaterial(props);
    mat.userData = { ...oldMat.userData, lowEndDowngraded: true };
    if (oldMat.onBeforeCompile) mat.onBeforeCompile = oldMat.onBeforeCompile;
    if (typeof oldMat.customProgramCacheKey === 'function') mat.customProgramCacheKey = oldMat.customProgramCacheKey;
    if (oldMat.defines) mat.defines = { ...oldMat.defines };
    cache.set(oldMat, mat);
    return mat;
  };
  scene.traverse((obj) => {
    if (!obj || !obj.isMesh || !obj.material) return;
    // Held first-person models and the firearm overlay keep authored shading.
    let p = obj, held = false;
    while (p) { if (p === vmGroup) { held = true; break; } p = p.parent; }
    if (held) return;
    if (Array.isArray(obj.material)) {
      obj.material = obj.material.map((m) => { const n = downgrade(m); if (n !== m) replaced++; else kept++; return n; });
    } else {
      const old = obj.material;
      const next = downgrade(old);
      if (next !== old) { obj.material = next; replaced++; } else kept++;
    }
  });
  DUST_QUALITY.materials = { replaced, kept, unique: cache.size };
}

// Low-end adaptive resolution: keep the 50 fps target by lowering the internal
// pixel budget in small steps when frames run behind, and recovering headroom
// gradually (60 Hz vsync naturally caps fps around 60). Only the low-end
// profile participates; high quality keeps its original fixed DPR.
function updateLowEndAdaptiveQuality(now) {
  if (!DUST_QUALITY.lowEnd) return;
  // Lazy state: animate() is invoked before this file's bottom consts execute.
  const lowEndPerf = DUST_QUALITY._perf || (DUST_QUALITY._perf = { emaMs: 16.7, lastAt: 0, startedAt: now, frames: 0, overSamples: 0, underSamples: 0 });
  if (!lowEndPerf.lastAt) { lowEndPerf.lastAt = now; return; }
  const raw = now - lowEndPerf.lastAt;
  lowEndPerf.lastAt = now;
  if (raw <= 0 || raw > 2000) return; // ignore tab-switch / startup stalls
  lowEndPerf.emaMs += (raw - lowEndPerf.emaMs) * 0.08;
  const fps = 1000 / lowEndPerf.emaMs;
  DUST_QUALITY.fps = +fps.toFixed(1);
  lowEndPerf.frames++;
  if (now - lowEndPerf.startedAt < 2500) return; // let shader compilation/streaming settle
  if (fps < DUST_QUALITY.targetFps) {
    lowEndPerf.overSamples++;
    lowEndPerf.underSamples = 0;
    // React faster when deeply below target (old iGPU at ~5-15 fps); normal
    // 45-49 fps dips take a slightly longer confirmation window.
    const needed = fps < 35 ? 8 : 24;
    if (lowEndPerf.overSamples >= needed) {
      const next = DUST_QUALITY.renderScale - (fps < 35 ? 0.08 : 0.06);
      if (next >= DUST_QUALITY.renderScaleMin - 1e-4) {
        applyLowEndRenderScale(next);
        DUST_QUALITY.lastScaleReason = 'fps ' + fps.toFixed(1) + ' below ' + DUST_QUALITY.targetFps;
      }
      lowEndPerf.overSamples = 0;
    }
  } else if (fps > 57.2) {
    lowEndPerf.underSamples++;
    lowEndPerf.overSamples = 0;
    if (lowEndPerf.underSamples >= 180) {
      const next = DUST_QUALITY.renderScale + 0.04;
      if (next <= DUST_QUALITY.renderScaleMax + 1e-4) {
        applyLowEndRenderScale(next);
        DUST_QUALITY.lastScaleReason = 'fps ' + fps.toFixed(1) + ' headroom';
      }
      lowEndPerf.underSamples = 0;
    }
  } else { lowEndPerf.overSamples = 0; lowEndPerf.underSamples = 0; }
}

function animate() {
  requestAnimationFrame(animate);
  updateLowEndAdaptiveQuality(performance.now());
  const dt = Math.min(clock.getDelta(), 0.05);
  if (cabin.fireLight) {
    const t = clock.elapsedTime;
    cabin.fireLight.intensity = 2.4 + Math.sin(t * 9.3) * 0.35 + Math.sin(t * 23.7) * 0.2;
  }
  updateGun(dt);
  updatePlayer(dt);
  updateSurvival(dt);
  updateGunEffects(dt);
  updateCrafting(dt);
  updateBandage(dt);
  updateBerryEating(dt);
  updateBerries();
  updateDeploy(dt);
  if (typeof updateDeployHold === 'function') updateDeployHold(dt);
  updateFurnaceHold(dt);
  updateCodeLockHold(dt);
  updateBow(dt);
  updateViewmodel(dt);
  if (typeof updateTorchLights === 'function') updateTorchLights(dt);
  updateSwing(dt);
  updateArrowSupports();
  updateCorpses(dt);
  updateBuildingShards(dt);
  updateThrown(dt);
  updateC4Charges(dt);
  updateRespawn();
  updateArrows(dt);
  updateSparks(dt);
  updateBlood(dt);
  updateFallingTrees(dt);
  updateFallingLogs(dt);
  updateSky(dt);
  applyViewmodelNightLighting(); // use this frame's outside-night factor for both lit tools/bow and the gun overlay
  updateWater(clock.elapsedTime);
  updatePickupUI();
  updateBuild(dt);
  updateBuildingLOD();
  updateShortGrass(dt);
  MP.update(dt);
  updateDeathBags(dt);
  updateGunTracers(dt);
  if (typeof updateOperatorLocal === 'function') updateOperatorLocal(dt);
  if (lowEndForest.enabled) updateLowEndTreeFoliageLOD();
  if (lowEndResourceLOD.enabled) updateLowEndResourceLOD();
  renderer.render(scene, camera);
  // Firearms use the dedicated reference-matched lens and fixed studio fill.
  // The overlay shares the depth buffer with the world only until clearDepth:
  // opaque gun surfaces occlude each other, while world geometry behind stays.
  if (!OP_THIRD_PERSON && vmGroup.parent === gunViewCamera) {
    const aspect = window.innerWidth / window.innerHeight;
    if (gunViewCamera.aspect !== aspect) { gunViewCamera.aspect = aspect; gunViewCamera.updateProjectionMatrix(); }
    renderer.autoClear = false;
    renderer.clearDepth();
    renderer.render(gunViewScene, gunViewCamera);
    renderer.autoClear = true;
  }
}
