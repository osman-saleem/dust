'use strict';
// Dust client stage: throwable C4 demolition charges. The model, sticky
// collision detection, blinking fuse, explosion VFX and offline structural
// damage live here. Holding C4 and left clicking throws ONE live charge from
// the selected stack; only that live charge can arm. Dragging the stack out
// of inventory is the ordinary inert item drop in stage 15 (no fuse). Online,
// the room owns the 7 s clock and each piece's hit count; clients only request
// arming against the physical collider they hit.
const { C4_FUSE_MS } = globalThis.DustRules;
const C4_STATS = { thrown: 0, dropped: 0, armed: 0, detonated: 0, structuresDestroyed: 0, lastTargetKind: null, lastTargetUid: null, lastPoint: null };
const C4_EXPLOSIONS = [];
const _c4ThrowDir = new THREE.Vector3();
const _c4ThrowEuler = new THREE.Euler(0, 0, 0, 'YXZ');

// LMB while holding C4: take one physical charge out of the selected stack
// and throw it along the view direction with the normal item arc. This is the
// only path that marks a dropped C4 as live (`c4Live` + phase `flying`), so a
// live charge is the only thing the contact resolver / server will arm.
function throwC4FromHand(slot = HOTBAR_START + selected) {
  if (vmId !== 'c4' || playerDead || !(health > 0)) return false;
  if (slot !== HOTBAR_START + selected) return false;
  const stack = inv[slot];
  if (!stack || stack.id !== 'c4' || !(stack.count > 0)) return false;
  stack.count--;
  if (stack.count <= 0) inv[slot] = null;
  // Aim from the live look angles at click time (same convention as firearms)
  // rather than the last rendered camera matrix, which can lag one mousemove.
  _c4ThrowEuler.set(pitch, headYaw, 0, 'YXZ');
  _c4ThrowDir.set(0, 0, -1).applyEuler(_c4ThrowEuler).normalize();
  const rec = spawnThrownItem('c4', 1, { c4Live: true, explosive: true, c4Phase: 'flying',
    fuseMs: C4_FUSE_MS, fuseRemainingMs: C4_FUSE_MS, endsAt: 0, stuck: false }, _c4ThrowDir);
  C4_STATS.thrown++;
  renderSlots();
  // Emptying the selected stack holsters it; remaining charges stay in hand
  // and each further left click throws the next one.
  if (!inv[slot]) selectHotbar(selected);
  return rec;
}

function c4MeshWorldPosition(rec) {
  const v = new THREE.Vector3();
  rec.mesh.updateWorldMatrix(true, false);
  rec.mesh.getWorldPosition(v);
  return v;
}

// True only when the charge sphere actually overlaps this solid collider.
function c4ColliderOverlaps(c, p, r) {
  if (!(c && (c.t === 4 || c.t === 5))) return false;
  if (p.y + r < c.y0 || p.y - r > c.y1) return false;
  const dx = p.x - c.x, dz = p.z - c.z;
  if (c.t === 4) {
    const lx = dx * c.cs - dz * c.sn, lz = dx * c.sn + dz * c.cs;
    return Math.abs(lx) <= c.hx + r && Math.abs(lz) <= c.hz + r;
  }
  if (pointInPoly([p.x, p.z], c.poly)) return true;
  const q = closestOnPoly(c.poly, p.x, p.z);
  return (p.x - q[0]) ** 2 + (p.z - q[1]) ** 2 <= r * r;
}

// Wall/floor/stairs/foundation colliders carry their build piece; a closed
// door's collider carries its deployable. Other solids never capture a C4.
function c4ContactTarget(rec) {
  if (!rec || rec.id !== 'c4' || rec.c4Phase !== 'flying') return null;
  const p = rec.mesh.position, r = 0.15;
  for (const c of nearbyColliders(p.x, p.z)) {
    if (!c4ColliderOverlaps(c, p, r)) continue;
    if (c.buildPieceRef && BUILD.pieces.includes(c.buildPieceRef)) return { kind: 'build', ref: c.buildPieceRef };
    const d = c.deployableRef;
    if (d && isDoorType(d.type) && DEPLOY.placed.includes(d)) return { kind: 'door', ref: d };
  }
  return null;
}

function attachC4ToTarget(rec) {
  if (!rec || rec.id !== 'c4' || rec.c4Phase !== 'armed') return false;
  if (rec.c4TargetKind !== 'build' && rec.c4TargetKind !== 'door') return false;
  let ref = rec.c4TargetRef || null;
  if (!ref && rec.c4TargetUid) {
    ref = rec.c4TargetKind === 'build'
      ? BUILD.pieces.find((p) => p.netUid === rec.c4TargetUid)
      : DEPLOY.placed.find((d) => d.netUid === rec.c4TargetUid && isDoorType(d.type));
  }
  if (ref) {
    rec.c4TargetRef = ref;
    if (rec.mesh.parent !== ref.group) ref.group.attach(rec.mesh);
    return true;
  }
  return false;
}

// Called by the landing resolver when a live flying charge (thrown by left
// click) meets a building piece/door, or reaches terrain/rest. Inert C4 from
// an inventory drag-out never has phase `flying`, so it can never arm.
function armC4(rec, hit) {
  if (!rec || rec.id !== 'c4' || rec.c4Phase !== 'flying' || rec.c4Live !== true) return false;
  const kind = hit && (hit.kind === 'build' || hit.kind === 'door') ? hit.kind : 'ground';
  rec.c4Phase = 'armed';
  rec.c4TargetKind = kind;
  rec.c4TargetRef = kind === 'ground' ? null : hit.ref;
  rec.c4TargetUid = rec.c4TargetRef ? (rec.c4TargetRef.netUid || null) : null;
  rec.stuck = kind !== 'ground'; rec.sleeping = true;
  rec.vel.set(0, 0, 0);
  rec.fuseRemainingMs = C4_FUSE_MS; rec.endsAt = performance.now() + C4_FUSE_MS;
  if (kind !== 'ground') attachC4ToTarget(rec);
  C4_STATS.armed++; C4_STATS.lastTargetKind = kind; C4_STATS.lastTargetUid = rec.c4TargetUid;
  if (MP && !applyingRemote && MP.online && rec.netUid) {
    MP.armC4(rec, kind, rec.c4TargetUid || '');
  }
  return true;
}

// Server c4:armed echo. It may arrive before or after the owner's local arm;
// both paths converge on the same record and authoritative wall-clock end.
function c4ApplyArmed(msg) {
  const rec = dropped.find((d) => d.netUid === msg.uid && d.id === 'c4');
  if (!rec || (rec.c4Phase !== 'flying' && rec.c4Phase !== 'armed')) return false;
  const kind = msg.targetKind === 'build' || msg.targetKind === 'door' ? msg.targetKind : 'ground';
  const first = rec.c4Phase !== 'armed';
  rec.c4Phase = 'armed'; rec.c4TargetKind = kind; rec.c4TargetUid = msg.targetUid || null;
  rec.stuck = kind !== 'ground'; rec.sleeping = true; rec.vel.set(0, 0, 0);
  rec.endsAt = performance.now() + Math.max(0, Number(msg.endsAt) - Date.now());
  rec.fuseRemainingMs = Math.max(0, rec.endsAt - performance.now());
  attachC4ToTarget(rec);
  if (first) { C4_STATS.armed++; C4_STATS.lastTargetKind = kind; C4_STATS.lastTargetUid = rec.c4TargetUid; }
  return true;
}

function removeC4Record(rec) {
  if (!rec) return;
  if (rec.mesh.parent) rec.mesh.parent.remove(rec.mesh);
  if (target === rec) target = null;
  const i = dropped.indexOf(rec); if (i >= 0) dropped.splice(i, 1);
}

// Pure local/offline demolition. Online the authoritative room removes the
// structure first and c4:explode only supplies the visual acknowledgement.
function detonateLocalC4(rec) {
  if (!rec || rec.id !== 'c4' || rec.c4Phase !== 'armed') return false;
  const point = c4MeshWorldPosition(rec);
  const kind = rec.c4TargetKind || 'ground', ref = rec.c4TargetRef;
  let destroyed = false, damage = 0;
  if (kind === 'build' && ref && BUILD.pieces.includes(ref)) {
    ref.c4Damage = (Number(ref.c4Damage) || Number(ref.c4Hits) || 0) + 1; ref.c4Hits = ref.c4Damage; damage = ref.c4Damage;
    if (damage >= buildC4Hits(normalizeTier(ref.tier))) { removePiece(ref); destroyed = true; }
  } else if (kind === 'door' && ref && DEPLOY.placed.includes(ref)) {
    ref.c4Damage = (Number(ref.c4Damage) || 0) + 1; damage = ref.c4Damage;
    if (damage >= doorC4Hits(ref.type)) { removeDeployable(ref); destroyed = true; }
  }
  rec.c4Phase = 'exploded';
  removeC4Record(rec);
  spawnC4Explosion(point, { uid: rec.netUid || null, targetKind: kind, targetUid: rec.c4TargetUid || null, destroyed, damage });
  C4_STATS.detonated++;
  if (destroyed) C4_STATS.structuresDestroyed++;
  return true;
}

function c4ApplyExploded(msg) {
  const rec = dropped.find((d) => d.netUid === msg.uid && d.id === 'c4');
  const point = rec ? c4MeshWorldPosition(rec) : new THREE.Vector3().fromArray(Array.isArray(msg.pos) ? msg.pos : [0, 0, 0]);
  if (msg.targetKind === 'build') {
    const piece = BUILD.pieces.find((p) => p.netUid === msg.targetUid);
    if (piece) { piece.c4Damage = Number(msg.damage) || piece.c4Damage || piece.c4Hits || 0; piece.c4Hits = piece.c4Damage; }
  } else if (msg.targetKind === 'door') {
    const door = DEPLOY.placed.find((d) => d.netUid === msg.targetUid);
    if (door) door.c4Damage = Number(msg.damage) || door.c4Damage || 0;
  }
  if (rec) { rec.c4Phase = 'exploded'; removeC4Record(rec); }
  spawnC4Explosion(point, { uid: msg.uid, targetKind: msg.targetKind, targetUid: msg.targetUid, destroyed: !!msg.destroyed, damage: Number(msg.damage) || 0 });
  C4_STATS.detonated++;
  if (msg.destroyed) C4_STATS.structuresDestroyed++;
  C4_STATS.lastTargetKind = msg.targetKind || 'ground'; C4_STATS.lastTargetUid = msg.targetUid || null;
  return true;
}

function updateC4Charges(dt) {
  for (const rec of dropped.slice()) {
    if (!rec || rec.id !== 'c4') continue;
    if (rec.c4Phase === 'armed') {
      rec.fuseRemainingMs = Math.max(0, rec.endsAt - performance.now());
      const led = rec.mesh && rec.mesh.userData && rec.mesh.userData.c4Led;
      if (led && led.material) {
        const urgency = 1 - rec.fuseRemainingMs / C4_FUSE_MS;
        led.material.emissiveIntensity = 0.35 + (Math.sin(performance.now() * (0.012 + urgency * 0.026)) > 0 ? 2.5 + urgency * 4 : 0.2);
      }
      // Offline has no room tick. Online (owner or observer) waits for the
      // authoritative c4:explode packet so only the server mutates structures.
      if (!(MP && MP.online && rec.netUid) && rec.fuseRemainingMs <= 0) detonateLocalC4(rec);
    }
  }
  updateC4ExplosionFx(dt);
}

function spawnC4Explosion(point, info = {}) {
  const p = point && point.isVector3 ? point.clone() : new THREE.Vector3().fromArray(point || [0, 0, 0]);
  C4_STATS.lastPoint = p.toArray();
  const group = { age: 0, ttl: 0.72, parts: [] };
  const mat = (color, opacity, additive = true) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, side: THREE.DoubleSide });
  const spawn = (geo, m, kind, vx = 0, vy = 0, vz = 0) => {
    const mesh = new THREE.Mesh(geo, m); mesh.position.copy(p); scene.add(mesh);
    group.parts.push({ mesh, kind, vx, vy, vz }); return mesh;
  };
  spawn(new THREE.IcosahedronGeometry(0.75, 2), mat(0xff7a22, 0.96), 'fire');
  spawn(new THREE.IcosahedronGeometry(0.46, 1), mat(0xffffd8, 0.98), 'core');
  const ring = spawn(new THREE.TorusGeometry(1, 0.055, 6, 36), mat(0xffd27b, 0.88), 'ring');
  ring.rotation.x = Math.PI / 2; ring.position.y += 0.12;
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * Math.PI * 2 + Math.random() * 0.35, sp = 3 + Math.random() * 6;
    const ember = spawn(new THREE.OctahedronGeometry(0.07 + Math.random() * 0.07, 0), mat(i % 3 ? 0xffb33d : 0xff6429, 0.98, i % 3 === 0), 'ember', Math.cos(a) * sp, 2.5 + Math.random() * 6, Math.sin(a) * sp);
    ember.material.blending = THREE.NormalBlending;
  }
  for (let i = 0; i < 9; i++) {
    const a = Math.random() * Math.PI * 2, sp = 0.5 + Math.random() * 1.4;
    spawn(new THREE.IcosahedronGeometry(0.38 + Math.random() * 0.38, 1), mat(i % 2 ? 0x343333 : 0x55504a, 0.65, false), 'smoke', Math.cos(a) * sp, 0.5 + Math.random() * 1.3, Math.sin(a) * sp);
  }
  group.info = { ...info };
  C4_EXPLOSIONS.push(group);
  return group;
}

function updateC4ExplosionFx(dt) {
  for (let i = C4_EXPLOSIONS.length - 1; i >= 0; i--) {
    const fx = C4_EXPLOSIONS[i]; fx.age += dt;
    const u = Math.min(1, fx.age / fx.ttl);
    for (const part of fx.parts) {
      const m = part.mesh, ma = m.material;
      if (part.kind === 'fire') { m.scale.setScalar(0.45 + u * 4.2); ma.opacity = (1 - u) ** 1.5 * 0.96; m.rotation.y += dt * 2.2; }
      else if (part.kind === 'core') { m.scale.setScalar(0.45 + u * 2.4); ma.opacity = Math.max(0, 1 - u * 2.3) * 0.98; }
      else if (part.kind === 'ring') { const sh = 0.35 + (1 - (1 - u) ** 3) * 6.5; m.scale.set(sh, sh, sh); ma.opacity = (1 - u) * 0.82; }
      else if (part.kind === 'ember') { part.vy -= 13 * dt; m.position.x += part.vx * dt; m.position.y += part.vy * dt; m.position.z += part.vz * dt; m.rotation.x += dt * 8; m.rotation.y += dt * 6; const k = Math.max(0, 1 - u * 1.15); m.scale.setScalar(k); ma.opacity = k; }
      else { m.position.x += part.vx * dt; m.position.y += part.vy * dt; m.position.z += part.vz * dt; m.scale.setScalar(0.55 + u * 2.6); m.rotation.x += dt * 0.3; ma.opacity = (1 - u) * 0.62; }
    }
    if (fx.age >= fx.ttl) {
      for (const part of fx.parts) { scene.remove(part.mesh); part.mesh.geometry.dispose(); part.mesh.material.dispose(); }
      C4_EXPLOSIONS.splice(i, 1);
    }
  }
}

const c4API = {
  durationMs: C4_FUSE_MS,
  buildHitsByTier: Object.fromEntries(TIERS.map((t) => [t.id, buildC4Hits(t.id)])),
  doorHitsByType: Object.fromEntries(DOOR_TYPES.map((kind) => [kind, doorC4Hits(kind)])),
  buildHits: buildC4Hits, doorHits: doorC4Hits,
  get stats() { return { ...C4_STATS, activeFx: C4_EXPLOSIONS.length, explosionFx: C4_EXPLOSIONS.length }; },
  get charges() { return dropped.filter((d) => d.id === 'c4' && d.c4Phase).map((d) => ({ id: d.netUid || null, phase: d.c4Phase, targetKind: d.c4TargetKind || null, targetUid: d.c4TargetUid || null, remainingMs: d.fuseRemainingMs || 0, stuck: !!d.stuck, parentName: d.mesh.parent ? d.mesh.parent.name || d.mesh.parent.type : null, position: c4MeshWorldPosition(d).toArray() })); },
  get inert() { return dropped.filter((d) => d.id === 'c4' && !d.c4Phase).map((d) => ({ id: d.netUid || null, count: d.count, sleeping: !!d.sleeping, position: d.mesh.position.toArray() })); },
  throwHeld: throwC4FromHand,
  get activeFx() { return C4_EXPLOSIONS.length; },
  spawnExplosion(point) { return spawnC4Explosion(point).parts.length; },
  tick(seconds) { updateC4Charges(seconds); return this.charges; },
};
