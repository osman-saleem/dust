// Dystopian Operator rig runtime for Dust.
// Loads one rigged GLB and creates lightweight instances whose layered pose stack
// combines full-body locomotion with masked upper-body carry/actions. The game
// remains authoritative for movement; this module only evaluates presentation.
import * as THREE from './three.module.js';
import { GLTFLoader } from './vendor/GLTFLoader.js';
import { clone as cloneSkeleton } from './vendor/SkeletonUtils.js';

export const OPERATOR_SLOTS = ['shirt', 'jacket', 'trousers', 'boots', 'rig'];
export const OPERATOR_OUTFIT_NAMES = {
  shirt: 'Outfit_Shirt', jacket: 'Outfit_Jacket', trousers: 'Outfit_Trousers',
  boots: 'Outfit_Boots', rig: 'Outfit_ChestRig',
};
const BASE_ALWAYS = ['Body_Head', 'Body_Hand_L', 'Body_Hand_R'];
const BASE_REGIONS = ['Body_Torso', 'Body_Arms', 'Body_Legs', 'Body_Feet', 'Underwear'];
const PREFIX_PARTS = [
  'Body_Head', 'Body_Torso', 'Body_Arms', 'Body_Legs', 'Body_Feet', 'Underwear',
  'Body_Hand_L', 'Body_Hand_R', 'Outfit_Shirt', 'Outfit_Jacket', 'Outfit_Trousers',
  'Outfit_Boots', 'Outfit_ChestRig',
];
const ARM_BONES = ['clavicle', 'upperarm', 'forearm', 'hand'];
const FINGER_BONES = ['thumb', 'index', 'middle', 'ring', 'pinky'];
const DEFAULT_CARRY = {
  rifle: 'rifle', uzi: 'uzi', bow: 'bow', axe: 'tool', pickaxe: 'tool',
  // Stone tier reuses the tool carry/action clips; the rock is swung like a
  // tool and the torch is held in the same right-hand tool grip.
  stone_axe: 'tool', stone_pickaxe: 'tool', rock: 'tool', torch: 'tool',
  wood: 'item', stone: 'item', metal_ore: 'item', high_quality_metal_ore: 'item', sulfur_ore: 'item',
  metal: 'item', high_quality_metal: 'item', sulfur: 'item', charcoal: 'item', gunpowder: 'item',
  arrow: 'item', rifle_bullets: 'item', '9mm_bullets': 'item', build_plan: 'item',
  furnace: 'item', chest: 'item', small_chest: 'item', door: 'item', ladder: 'item', code_lock: 'item',
};
const UPPER_MASK_BASES = ['spine_02', 'chest', 'clavicle', 'upperarm', 'forearm', 'hand'];
const EMPTY_MP = {};

export function sanitizeNodeName(name) {
  return THREE.PropertyBinding.sanitizeNodeName(String(name || ''));
}

export function sanitizeEquipment(eq) {
  const out = {};
  if (!eq || typeof eq !== 'object') return out;
  for (const slot of OPERATOR_SLOTS) {
    const v = eq[slot];
    if (typeof v === 'string' && /^[a-z0-9_]{1,40}$/i.test(v)) out[slot] = v;
  }
  return out;
}

export function carryKindForItem(id) {
  if (!id) return 'unarmed';
  return DEFAULT_CARRY[id] || 'item';
}

export function itemClassFor(id) {
  if (!id) return 'unarmed';
  return carryKindForItem(id);
}

function prepareClip(clip) {
  const quat = new Map();
  const pos = new Map();
  for (const track of clip.tracks) {
    const dot = track.name.lastIndexOf('.');
    if (dot < 0) continue;
    const bone = track.name.slice(0, dot);
    const prop = track.name.slice(dot + 1);
    if (prop === 'quaternion') quat.set(bone, { times: track.times, values: track.values });
    else if (prop === 'position') pos.set(bone, { times: track.times, values: track.values });
  }
  return { name: clip.name, duration: clip.duration, quat, pos };
}

export async function loadOperatorCharacter(basePath = './assets/operator/') {
  const loader = new GLTFLoader();
  const [gltf, manifest] = await Promise.all([
    loader.loadAsync(basePath + 'operator_character.glb'),
    fetch(basePath + 'operator_character.json').then((r) => r.json()),
  ]);
  const clips = new Map();
  for (const c of gltf.animations) clips.set(c.name, prepareClip(c));
  const meta = new Map(manifest.clips.map((c) => [c.name, c]));
  return { gltf, manifest, clips, meta, warnings: [] };
}

function sampleLinear(times, values, comps, t, out) {
  const n = times.length;
  if (n === 0) return false;
  if (t <= times[0] || n === 1) {
    for (let k = 0; k < comps; k++) out[k] = values[k];
    return true;
  }
  if (t >= times[n - 1]) {
    const b = (n - 1) * comps;
    for (let k = 0; k < comps; k++) out[k] = values[b + k];
    return true;
  }
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid] <= t) lo = mid; else hi = mid;
  }
  const span = times[hi] - times[lo] || 1;
  const u = (t - times[lo]) / span;
  const a = lo * comps, b = hi * comps;
  for (let k = 0; k < comps; k++) out[k] = values[a + k] + (values[b + k] - values[a + k]) * u;
  return true;
}

const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _v3 = new THREE.Vector3();
const _qIdentity = new THREE.Quaternion();

function sampleQuatTrack(track, t, out) {
  const n = track.times.length;
  if (n === 0) return false;
  if (t <= track.times[0] || n === 1) {
    out.set(track.values[0], track.values[1], track.values[2], track.values[3]);
    return true;
  }
  if (t >= track.times[n - 1]) {
    const b = (n - 1) * 4;
    out.set(track.values[b], track.values[b + 1], track.values[b + 2], track.values[b + 3]);
    return true;
  }
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (track.times[mid] <= t) lo = mid; else hi = mid;
  }
  const span = track.times[hi] - track.times[lo] || 1;
  const u = Math.max(0, Math.min(1, (t - track.times[lo]) / span));
  const a = lo * 4, b = hi * 4, v = track.values;
  _q1.set(v[a], v[a + 1], v[a + 2], v[a + 3]);
  _q2.set(v[b], v[b + 1], v[b + 2], v[b + 3]);
  out.copy(_q1).slerp(_q2, u);
  return true;
}

function samplePosTrack(track, t, out) {
  const n = track.times.length;
  if (n === 0) return false;
  let lo = 0, hi = n - 1;
  if (t <= track.times[0] || n === 1) {
    out.set(track.values[0], track.values[1], track.values[2]);
    return true;
  }
  if (t >= track.times[n - 1]) {
    const b = (n - 1) * 3;
    out.set(track.values[b], track.values[b + 1], track.values[b + 2]);
    return true;
  }
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (track.times[mid] <= t) lo = mid; else hi = mid;
  }
  const u = (t - track.times[lo]) / (track.times[hi] - track.times[lo] || 1);
  const a = lo * 3, b = hi * 3, v = track.values;
  out.set(v[a] + (v[b] - v[a]) * u, v[a + 1] + (v[b + 1] - v[a + 1]) * u, v[a + 2] + (v[b + 2] - v[a + 2]) * u);
  return true;
}

const _locoDirName = ['f', 'b', 'l', 'r'];
const DIR_VECTORS = {
  idle: ['idle', 0], walk_f: ['walk_f', 1], walk_b: ['walk_b', -1], walk_l: ['walk_l', 1], walk_r: ['walk_r', -1],
};

// ---------------------------------------------------------------------------
// OperatorCharacter: one world/remote avatar instance.
// ---------------------------------------------------------------------------
export class OperatorCharacter {
  constructor(asset, opts = {}) {
    this.asset = asset;
    this.id = opts.id || '';
    this.name = String(opts.name || 'Wanderer').slice(0, 24);
    this.color = opts.color || '#4f8fc0';
    this.root = new THREE.Group();
    this.root.name = 'operator-' + this.id;
    this.root.userData.playerModel = 'operator-rigged-player';
    this.root.userData.playerId = this.id;

    this.visual = new THREE.Group();
    this.visual.name = 'operator-rig-visual';
    this.root.add(this.visual);
    this.model = cloneSkeleton(asset.gltf.scene);
    this.model.name = 'operator-rig-model';
    this.model.rotation.y = Math.PI; // exported glTF faces +Z; game forward is -Z
    this.model.updateMatrixWorld(true);
    this.visual.add(this.model);

    this.parts = {};
    this.meshes = [];
    this.bones = {};
    this.root.traverse((o) => {});
    this.model.traverse((o) => {
      if (o.isMesh) {
        this.meshes.push(o);
        o.frustumCulled = false;
        o.castShadow = false;
        o.receiveShadow = false;
        for (const part of PREFIX_PARTS) {
          if (o.name === part || o.name.startsWith(part + '_')) {
            (this.parts[part] || (this.parts[part] = [])).push(o);
            break;
          }
        }
        // Make the low-poly clothing/skin materials consistent with the game's fog.
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) if (m && m.isMeshStandardMaterial) { m.side = THREE.DoubleSide; m.roughness = Math.max(0.72, m.roughness ?? 0.9); m.metalness = Math.min(m.metalness ?? 0, 0.15); }
      } else if (o.isBone) {
        this.bones[o.name] = o;
      }
    });
    this.boneList = Object.values(this.bones);
    this.boneCount = this.boneList.length;
    this.restQ = new Map();
    this.restP = new Map();
    for (const [name, b] of Object.entries(this.bones)) {
      this.restQ.set(name, b.quaternion.clone());
      this.restP.set(name, b.position.clone());
      b.userData.restQ = b.quaternion.clone();
      b.userData.restP = b.position.clone();
    }
    this.hips = this.bones.hips || null;
    this._tmpQ = new Map();
    this._baseQ = new Map();
    this._carryQ = new Map();
    this._actionQ = new Map();
    this._finalQ = new Map();
    for (const name of Object.keys(this.bones)) {
      this._baseQ.set(name, new THREE.Quaternion()); this._carryQ.set(name, new THREE.Quaternion());
      this._actionQ.set(name, new THREE.Quaternion()); this._finalQ.set(name, new THREE.Quaternion());
    }
    this._hipsP = new THREE.Vector3();
    this._hipsPBase = new THREE.Vector3();
    this._hipsCarry = new THREE.Vector3();

    this.equipment = {};
    this.setEquipment(opts.equipment || {});
    this._initAnimState();
    this.nameSprite = null;
    this._name = '';
    this._nameMat = null;
    if (opts.name) this.setName(this.name);
    this._onAnimEvent = typeof opts.onAnimEvent === 'function' ? opts.onAnimEvent : null;
    this.root.userData.animation = EMPTY_MP;
  }

  setEquipment(eq) {
    this.equipment = sanitizeEquipment(eq);
    const hidden = new Set();
    if (this.equipment.shirt) hidden.add('Body_Torso');
    if (this.equipment.jacket) hidden.add('Body_Arms');
    if (this.equipment.trousers) { hidden.add('Body_Legs'); hidden.add('Underwear'); }
    if (this.equipment.boots) hidden.add('Body_Feet');
    for (const part of PREFIX_PARTS) {
      let show = BASE_ALWAYS.includes(part) || (BASE_REGIONS.includes(part) && !hidden.has(part));
      for (const slot of OPERATOR_SLOTS) if (OPERATOR_OUTFIT_NAMES[slot] === part) show = !!this.equipment[slot];
      for (const m of (this.parts[part] || [])) m.visible = show;
    }
    return this.equipment;
  }

  setName(name) {
    this._name = String(name || 'Player').slice(0, 24);
    this.root.userData.playerName = this._name;
    if (this.nameSprite) {
      this.root.remove(this.nameSprite);
      if (this._nameMat) { this._nameMat.map?.dispose(); this._nameMat.dispose(); }
      this.nameSprite = null;
    }
    if (typeof document === 'undefined') return;
    const cv = document.createElement('canvas'); cv.width = 512; cv.height = 112;
    const ctx = cv.getContext('2d');
    let font = 54;
    ctx.font = '800 ' + font + 'px system-ui, -apple-system, "Segoe UI", sans-serif';
    while (ctx.measureText(this._name).width > 410 && font > 30) { font -= 2; ctx.font = '800 ' + font + 'px system-ui, -apple-system, "Segoe UI", sans-serif'; }
    const textW = ctx.measureText(this._name).width;
    const pillW = Math.max(190, Math.min(500, textW + 92)), x0 = (512 - pillW) / 2;
    ctx.clearRect(0, 0, 512, 112);
    ctx.fillStyle = 'rgba(13, 19, 27, 0.80)';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x0, 11, pillW, 90, 34); else ctx.rect(x0, 11, pillW, 90);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 3; ctx.stroke();
    ctx.fillStyle = /^#[0-9a-fA-F]{3,8}$/.test(this.color) ? this.color : '#4f8fc0';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x0 + 15, 28, 14, 56, 7); else ctx.rect(x0 + 15, 28, 14, 56);
    ctx.fill();
    ctx.fillStyle = '#fff7e8'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.65)'; ctx.shadowBlur = 7; ctx.shadowOffsetY = 2;
    ctx.fillText(this._name, 256 + 8, 59);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace; tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, fog: false });
    this._nameMat = mat;
    const sprite = new THREE.Sprite(mat);
    sprite.name = 'player-name-tag';
    sprite.scale.set(1.95, 0.43, 1);
    sprite.position.set(0, 2.17, 0);
    sprite.renderOrder = 100;
    this.root.add(sprite);
    this.nameSprite = sprite;
  }

  _initAnimState() {
    this.anim = {
      time: 0, locoKey: 'idle', locoPrev: 'idle', locoBlend: 1, locoCycle: 0,
      carryKey: 'unarmed', carryPrev: 'unarmed', carryBlend: 1,
      carryTime: 0, action: null, actionPrev: null, actionBlend: 0,
      wasOnGround: true, landTimer: 0, airTimer: 0, lastJumpTime: -1,
      treeCache: new Map(),
    };
  }

  _sampleInto(clipName, t, dst) {
    const clip = this.asset.clips.get(clipName);
    if (!clip) return false;
    for (const [name, b] of Object.entries(this.bones)) {
      const track = clip.quat.get(name);
      if (track) sampleQuatTrack(track, t, dst.get(name)); else dst.get(name).copy(this.restQ.get(name));
    }
    return true;
  }

  _sampleBase(clipName, t) {
    const clip = this.asset.clips.get(clipName);
    if (!clip) return;
    for (const name of Object.keys(this.bones)) {
      const dst = this._baseQ.get(name);
      const track = clip.quat.get(name);
      if (track) sampleQuatTrack(track, t, dst); else dst.copy(this.restQ.get(name));
    }
    if (this.hips) {
      const pt = clip.pos.get('hips');
      if (pt) samplePosTrack(pt, t, this._hipsPBase); else this._hipsPBase.copy(this.restP.get('hips'));
    }
  }

  _sampleMasked(clipName, t, dst, mask) {
    const clip = this.asset.clips.get(clipName);
    if (!clip) return false;
    for (const name of mask) {
      const dstQ = dst.get(name);
      if (!dstQ) continue;
      const track = clip.quat.get(name);
      if (track) sampleQuatTrack(track, t, dstQ); else dstQ.copy(this.restQ.get(name));
    }
    return true;
  }

  _upperMask() {
    if (!this._upperMaskCache || this._upperMaskCacheSource !== this.restQ.size) {
      const arr = [];
      for (const name of Object.keys(this.bones)) {
        let yes = name === 'spine_02' || name === 'chest';
        if (!yes) for (const base of UPPER_MASK_BASES.slice(2)) if (name.startsWith(base)) { yes = true; break; }
        if (!yes) for (const f of FINGER_BONES) if (name.startsWith(f)) { yes = true; break; }
        if (yes) arr.push(name);
      }
      this._upperMaskCache = arr; this._upperMaskCacheSource = this.restQ.size;
    }
    return this._upperMaskCache;
  }

  _chooseLocomotion(state, dt) {
    const a = this.anim;
    const moving = !!state.moving || (Number(state.speed) || 0) > 0.15;
    const crouching = !!state.crouching;
    const air = state.onGround === false;
    let key = 'idle', cycleRate = 1 / 3.0, dur = 3.0, loop = true;
    if (air) {
      a.airTimer += dt;
      if (a.airTimer < 0.20) {
        key = 'jump_start'; dur = 0.20; cycleRate = 1 / dur;
        a.locoCycle = Math.min(1, a.airTimer / 0.20);
      } else {
        key = 'jump_air'; dur = 0.50; cycleRate = 1 / dur;
        a.locoCycle = ((a.airTimer - 0.20) / 0.50) % 1;
      }
    } else {
      if (!a.wasOnGround) { a.landTimer = 0.26; }
      a.airTimer = 0;
      if (a.landTimer > 0) {
        a.landTimer = Math.max(0, a.landTimer - dt);
        key = 'jump_land'; dur = 0.26; cycleRate = 1 / 0.26;
        a.locoCycle = Math.min(1, 1 - a.landTimer / 0.26);
      } else if (crouching) {
        if (moving) {
          const mode = this._moveMode(state, crouching);
          key = 'crouch_walk_' + mode; dur = mode === 'b' ? 0.74 : 0.70;
          const spdRef = 1.7;
          cycleRate = Math.max(0.55, Math.min(1.5, (Number(state.speed) || 1.2) / spdRef)) / dur;
        } else { key = 'crouch_idle'; dur = 2.6; cycleRate = 1 / dur; }
      } else if (moving) {
        if (state.sprinting) { key = 'sprint_f'; dur = 0.44; cycleRate = Math.max(0.7, Math.min(1.35, (Number(state.speed) || 5.8) / 5.824)) / dur; }
        else {
          const mode = this._moveMode(state, false);
          key = 'walk_' + mode;
          dur = mode === 'b' ? 0.58 : 0.52;
          cycleRate = Math.max(0.55, Math.min(1.45, (Number(state.speed) || 3.64) / 3.64)) / dur;
        }
      } else { key = 'idle'; dur = 3.0; cycleRate = 1 / dur; }
    }
    a.wasOnGround = !air;
    return { key, dur, cycleRate, loop };
  }

  _moveMode(state, crouching) {
    const vel = state.velocity;
    const yaw = Number(state.yaw) || 0;
    let lf = 0, lr = 0;
    if (state.moveLocal) { lf = Number(state.moveLocal.f) || 0; lr = Number(state.moveLocal.r) || 0; }
    else if (vel && Number.isFinite(vel.x) && Number.isFinite(vel.z)) {
      const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
      const rx = Math.cos(yaw), rz = -Math.sin(yaw);
      lf = vel.x * fx + vel.z * fz; lr = vel.x * rx + vel.z * rz;
    } else if (state.moving) { lf = 1; }
    if (Math.abs(lf) >= Math.abs(lr)) return lf >= 0 ? 'f' : 'b';
    // actor-left is local -X after the PI-facing model wrapper
    return lr < 0 ? 'l' : 'r';
  }

  /**
   * Evaluate the layered pose stack.
   * state: {
   *   moving, sprinting, crouching, onGround, speed:Number, velocity:{x,z}, yaw,
   *   carryKey: 'rifle'|'uzi'|'bow'|'tool'|'item'|'unarmed',
   *   action: {name, t, weight?} | null,
   *   lookYaw, lookPitch
   * }
   */
  update(dt, state = {}) {
    dt = Math.max(0, Math.min(0.1, Number(dt) || 0));
    const a = this.anim;
    a.time += dt;
    const loco = this._chooseLocomotion(state, dt);
    if (loco.key !== a.locoKey) { a.locoPrev = a.locoKey; a.locoKey = loco.key; a.locoBlend = 0; }
    if (a.locoBlend < 1) a.locoBlend = Math.min(1, a.locoBlend + dt / 0.12);
    if (state.onGround !== false && a.landTimer <= 0 && loco.key !== 'jump_land' && loco.key !== 'jump_start') {
      a.locoCycle = (a.locoCycle + dt * loco.cycleRate) % 1;
      if (a.locoCycle < 0) a.locoCycle += 1;
    }
    const curClip = this.asset.clips.get(loco.key);
    const curDur = curClip ? curClip.duration : loco.dur;
    const baseT = a.locoCycle * curDur;
    this._sampleBase(loco.key, baseT);
    if (a.locoBlend < 1) {
      const prev = this.asset.clips.get(a.locoPrev);
      if (prev) {
        const prevDur = prev.duration;
        const prevT = a.locoCycle * prevDur;
        for (const name of Object.keys(this.bones)) {
          const track = prev.quat.get(name);
          if (!track) continue;
          sampleQuatTrack(track, prevT, _q1);
          const bq = this._baseQ.get(name);
          bq.copy(bq).slerp(_q1, 1 - a.locoBlend);
        }
        // Blend hips vertical/lateral translation too.
        const pt = prev.pos.get('hips');
        if (pt && this.hips) {
          const tmp = new THREE.Vector3();
          samplePosTrack(pt, prevT, tmp);
          this._hipsPBase.lerp(tmp, 1 - a.locoBlend);
        }
      }
    }

    // Carry overlay ---------------------------------------------------------
    const carryKey = state.carryKey || 'unarmed';
    if (carryKey !== a.carryKey) { a.carryPrev = a.carryKey; a.carryKey = carryKey; a.carryBlend = 0; }
    if (a.carryBlend < 1) a.carryBlend = Math.min(1, a.carryBlend + dt / 0.20);
    const carryClip = this.asset.clips.get('carry_' + a.carryKey) || this.asset.clips.get('carry_unarmed');
    const carryDur = carryClip ? carryClip.duration : 2.0;
    const carryT = ((a.time % carryDur) / carryDur) * carryDur;
    const upper = this._upperMask();
    if (carryClip) this._sampleMasked(carryClip.name, carryT, this._carryQ, upper);
    if (a.carryBlend < 1) {
      const prev = this.asset.clips.get('carry_' + a.carryPrev) || this.asset.clips.get('carry_unarmed');
      if (prev) {
        this._sampleMasked(prev.name, (a.time % prev.duration), this._actionQ, upper);
        for (const name of upper) {
          const cq = this._carryQ.get(name);
          const pq = this._actionQ.get(name);
          const target = cq.clone();
          pq.slerp(target, a.carryBlend);
          cq.copy(pq);
        }
      }
    }
    // Combine base + carry. Initially use base; copy only the masked bones.
    for (const name of Object.keys(this.bones)) this._finalQ.get(name).copy(this._baseQ.get(name));
    if (a.carryBlend > 0.001) {
      for (const name of upper) {
        const bq = this._finalQ.get(name);
        bq.slerp(this._carryQ.get(name), a.carryBlend);
      }
    }

    // Action overlay --------------------------------------------------------
    const action = state.action && state.action.name ? state.action : null;
    if (action) {
      const clipName = action.name;
      const clip = this.asset.clips.get(clipName);
      if (clip) {
        const tNorm = Math.max(0, Math.min(1, Number(action.t) || 0));
        const w = Math.max(0, Math.min(1, action.weight == null ? 1 : Number(action.weight)));
        this._sampleMasked(clip.name, tNorm * clip.duration, this._actionQ, upper);
        for (const name of upper) {
          const fq = this._finalQ.get(name);
          fq.slerp(this._actionQ.get(name), w);
        }
        a.action = { name: clipName, t: tNorm };
      } else { a.action = null; }
    } else a.action = null;

    // Optional small head look (used for free-look/remote aim), relative to body.
    const lookYaw = Math.max(-1.25, Math.min(1.25, Number(state.lookYaw) || 0));
    const lookPitch = Math.max(-0.8, Math.min(0.8, Number(state.lookPitch) || 0));
    if (Math.abs(lookYaw) + Math.abs(lookPitch) > 1e-4) {
      this._addRestDelta(this._finalQ.get('neck'), 'neck',
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -lookPitch * 0.35)
          .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), lookYaw * 0.4)));
      this._addRestDelta(this._finalQ.get('head'), 'head',
        new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -lookPitch * 0.55)
          .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), lookYaw * 0.6)));
    }

    // Commit pose -----------------------------------------------------------
    for (const [name, b] of Object.entries(this.bones)) {
      b.quaternion.copy(this._finalQ.get(name));
      if (name !== 'hips') b.position.copy(this.restP.get(name));
    }
    if (this.hips) this.hips.position.copy(this._hipsPBase);
    this.visual.position.x = 0; this.visual.position.y = 0; this.visual.position.z = 0;
    this.root.userData.animation = {
      loco: a.locoKey, carry: a.carryKey, action: a.action ? a.action.name : null,
      cycle: a.locoCycle, crouching: !!state.crouching, moving: !!state.moving, sprinting: !!state.sprinting,
    };
    this.root.updateMatrixWorld(true);
    return this.root.userData.animation;
  }

  _addRestDelta(dstLocalQ, boneName, deltaArmatureSpace) {
    const rq = this.restQ.get(boneName);
    if (!rq) return;
    const local = new THREE.Quaternion().copy(rq).invert().multiply(deltaArmatureSpace).multiply(rq);
    dstLocalQ.multiply(local);
  }

  // Third-person held prop attachments are managed by a small external manager
  // (game hooks) so this module stays free of item-builder dependencies.
  dispose() {
    if (this.nameSprite) {
      this.root.remove(this.nameSprite);
      if (this._nameMat) { this._nameMat.map?.dispose(); this._nameMat.dispose(); }
      this.nameSprite = null;
    }
    if (this.root.parent) this.root.parent.remove(this.root);
    for (const m of this._nameMat ? [this._nameMat] : []) m.dispose?.();
  }
}

// ---------------------------------------------------------------------------
// First-person arms helper: solve a two-bone arm to a target in overlay space.
// This uses the live bone world transforms from the cloned skeleton, so it is
// independent of the model's camera-facing root transform.
// ---------------------------------------------------------------------------
const _ikX = new THREE.Vector3(), _ikY = new THREE.Vector3(), _ikZ = new THREE.Vector3();
const _ikS = new THREE.Vector3(), _ikE = new THREE.Vector3(), _ikT = new THREE.Vector3();
const _ikDir = new THREE.Vector3(), _ikPerp = new THREE.Vector3(), _ikC = new THREE.Vector3();
const _ikPalDirection = new THREE.Vector3();
const _ikQa = new THREE.Quaternion(), _ikQb = new THREE.Quaternion(), _ikQc = new THREE.Quaternion();

export function solveArmIK(character, side, targetWorld, hintWorld, options = {}) {
  const sf = side > 0 ? 'L' : 'R';
  const upper = character.bones['upperarm' + sf], fore = character.bones['forearm' + sf], hand = character.bones['hand' + sf];
  const clav = character.bones['clavicle' + sf];
  if (!upper || !fore || !hand) return false;
  character.root.updateMatrixWorld(true);
  // Reset arm chain to its bind-like state from the last clip evaluation? Keep
  // clavicle; solve upper/fore/hand from world-space geometry.
  upper.getWorldPosition(_ikS);
  fore.getWorldPosition(_ikE);
  hand.getWorldPosition(_ikT);
  const L1 = _ikE.distanceTo(_ikS), L2 = _ikT.distanceTo(_ikE);
  const palmOffset = options.palmOffset == null ? 0.055 : options.palmOffset;
  _ikDir.copy(targetWorld).sub(_ikS);
  let d = _ikDir.length();
  if (d < 1e-5) return false;
  const dir = _ikDir.clone().multiplyScalar(1 / d);
  // The wrist sits behind the palm along the hand's knuckle direction. Callers
  // that orient the hand explicitly pass that world direction; otherwise the
  // shoulder->palm line is a good approximation.
  const targetWrist = options.palmDir
    ? targetWorld.clone().addScaledVector(_ikPalDirection.copy(options.palmDir).normalize(), -palmOffset)
    : targetWorld.clone().addScaledVector(dir, -palmOffset);
  _ikDir.copy(targetWrist).sub(_ikS);
  d = _ikDir.length();
  if (d < 1e-5) return false;
  _ikDir.multiplyScalar(1 / d);
  const dc = Math.max(Math.abs(L1 - L2) + 1e-4, Math.min(L1 + L2 - 2e-4, d));
  const a = (L1 * L1 - L2 * L2 + dc * dc) / (2 * dc);
  const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
  _ikPerp.copy(hintWorld).addScaledVector(_ikDir, -hintWorld.dot(_ikDir));
  if (_ikPerp.lengthSq() < 1e-8) _ikPerp.set(0, -1, 0).addScaledVector(_ikDir, _ikDir.y);
  _ikPerp.normalize();
  _ikC.copy(_ikS).addScaledVector(_ikDir, a).addScaledVector(_ikPerp, h); // elbow
  // --- upper arm world delta ------------------------------------------------
  const curElbow = _ikE.clone();
  _ikQa.setFromUnitVectors(_ikC.clone().sub(_ikS).normalize(), _ikC.clone().sub(_ikS).normalize()); // no-op placeholder
  // Direction from shoulder to current elbow vs solved elbow.
  const curDir = curElbow.clone().sub(_ikS).normalize();
  const wantDir = _ikC.clone().sub(_ikS).normalize();
  _ikQa.setFromUnitVectors(curDir, wantDir);
  upper.getWorldQuaternion(_ikQb);
  const wantUpperWorld = _ikQa.clone().multiply(_ikQb);
  upper.parent.getWorldQuaternion(_ikQc);
  upper.quaternion.copy(_ikQc.clone().invert().multiply(wantUpperWorld));
  upper.updateMatrixWorld(true);
  // --- forearm world delta --------------------------------------------------
  character.root.updateMatrixWorld(true);
  fore.getWorldPosition(_ikE);
  hand.getWorldPosition(_ikT);
  const curFore = _ikT.clone().sub(_ikE).normalize();
  const wantFore = targetWrist.clone().sub(_ikE).normalize();
  _ikQa.setFromUnitVectors(curFore, wantFore);
  fore.getWorldQuaternion(_ikQb);
  const wantForeWorld = _ikQa.clone().multiply(_ikQb);
  fore.parent.getWorldQuaternion(_ikQc);
  fore.quaternion.copy(_ikQc.clone().invert().multiply(wantForeWorld));
  fore.updateMatrixWorld(true);
  character.root.updateMatrixWorld(true);
  return true;
}
