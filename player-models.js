// Blocky third-person player model used for every other person in the shared
// Dust world. The model is built only from boxes (plus one line for the bow
// string) and has procedural walk, sprint, jump, tool-swing and bow-draw poses.

import * as THREE from 'three';

const BOX = new THREE.BoxGeometry(1, 1, 1);
const SKIN_TONES = ['#e6b58c', '#c98d64', '#9a6a4e', '#f0c39d', '#b77c55'];
const HAIR_TONES = ['#3b2a20', '#5a3a22', '#26242a', '#7a5735', '#a17a45'];
const BOW_DRAW_TIME = 1.0;
const WALK_REF = 3.64;
const REMOTE_GUN_SCALE = 0.27;
// The authored native gun points down +X (Rifle) or -X (Uzi). These yaws map
// the muzzle to the avatar's forward -Z axis and the receiver sits between the
// two hands in front of the chest. The anchor is a child of the upper body.
const REMOTE_GUN_VIEWS = {
  rifle: { pos: [0.155, 0.325, -0.43], yaw: Math.PI / 2 },
  uzi: { pos: [0.155, 0.345, -0.40], yaw: -Math.PI / 2 },
};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smooth = (t) => t * t * (3 - 2 * t);
const easeOut = (t) => 1 - Math.pow(1 - t, 3);
const easeIn = (t) => t * t * t;
function finite(v, fallback = 0) { return Number.isFinite(v) ? v : fallback; }
function wrapPi(a) {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}
// Tool-family ids this blocky avatar can hold. The shared DustRules table is
// the source of truth for swing eligibility (axe/pickaxe/stone tier/rock/
// hammer); the explicit list keeps model construction robust without it.
const BLOCKY_TOOL_IDS = ['axe', 'pickaxe', 'stone_axe', 'stone_pickaxe', 'rock', 'torch'];
function isToolSwingId(tool) {
  if (!tool) return false;
  const rules = globalThis.DustRules;
  if (rules && typeof rules.toolDef === 'function') return !!rules.toolDef(tool);
  return BLOCKY_TOOL_IDS.indexOf(tool) !== -1 || tool === 'hammer';
}
// Items this avatar has its own box-built hand prop for. Every other item in
// the canonical ITEMS table is still holdable: it is built lazily from the
// shared Stage-17b held-item models (materials, consumables, deployables,
// hammer, ...) and mounted on the same right-hand anchor. The holdable set is
// read from the shared ITEMS table at runtime so a newly added item needs no
// change here (mirrors shared/game-rules.js holdableItemIds).
const BLOCKY_NATIVE_HOLD_IDS = BLOCKY_TOOL_IDS.concat(['bow', 'rifle', 'uzi']);
export function isWorldHoldableId(id) {
  if (!id || typeof id !== 'string') return false;
  const rules = globalThis.DustRules;
  if (rules && rules.ITEMS && typeof rules.holdableItemIds === 'function') return rules.holdableItemIds(rules.ITEMS).includes(id);
  const items = rules && rules.ITEMS;
  if (items) return Object.prototype.hasOwnProperty.call(items, id) && !items[id].wearSlot;
  return BLOCKY_NATIVE_HOLD_IDS.indexOf(id) !== -1;
}

export class BlockyPlayer {
  constructor({ id = '', name = 'Player', color = '#4f8fc0', seed = 0 } = {}) {
    this.id = id;
    this.name = name;
    this.color = color;
    this.root = new THREE.Group();
    this.root.name = 'remote-player-' + id;
    this.root.userData.playerModel = 'blocky-voxel-player';
    this.root.userData.playerId = id;
    this.root.userData.playerName = name;
    this.root.userData.playerColor = color;

    this.visual = new THREE.Group();
    this.visual.name = 'player-visual';
    this.root.add(this.visual);
    this._materials = [];
    this._time = 0;
    this._phase = 0;
    this._move = 0;
    this._sprint = 0;
    this._airborneBlend = 0;
    this._bowDraw = 0;
    this._gunKick = 0;
    this._gunKickVel = 0;
    this._gunShots = 0;
    this._gunLastShot = null;
    this._tool = '';
    this._torchLit = false;
    this.torchFlame = null;
    this.torchTip = null;
    this._torchEmberMat = null;
    this._name = '';
    this.nameSprite = null;
    this._seed = Math.abs(Number(seed) || 0);

    const shirt = this._mat(color, 0.88);
    const shirtDark = this._mat(new THREE.Color(color).multiplyScalar(0.72), 0.92);
    const accent = this._mat(new THREE.Color(color).lerp(new THREE.Color('#fff2cb'), 0.45), 0.8);
    const pants = this._mat(new THREE.Color('#354151').lerp(new THREE.Color(color).multiplyScalar(0.3), 0.18), 0.96);
    const boots = this._mat('#2c2521', 0.98);
    const skin = this._mat(SKIN_TONES[this._seed % SKIN_TONES.length], 0.94);
    const skinShade = this._mat(new THREE.Color(SKIN_TONES[this._seed % SKIN_TONES.length]).multiplyScalar(0.84), 0.95);
    const hair = this._mat(HAIR_TONES[(this._seed + 2) % HAIR_TONES.length], 0.98);
    const eyeWhite = this._mat('#f8f1df', 0.8);
    const eyeDark = this._mat('#1d1a1c', 0.7);
    const pack = this._mat('#735133', 0.96);
    const packDark = this._mat('#523922', 0.96);
    const wood = this._mat('#82542d', 0.92);
    const woodLight = this._mat('#b4814e', 0.9);
    const steel = this._mat('#aeb9c2', 0.42, 0.55);
    const steelDark = this._mat('#5d6872', 0.55, 0.5);
    const stringMat = this._mat('#e8dfc4', 0.8);
    const fletch = this._mat('#d95645', 0.85);
    this._skin = skin;
    this._skinShade = skinShade;

    // ---- Lower body ------------------------------------------------------
    this.legL = new THREE.Group(); this.legL.name = 'leg-left'; this.legL.position.set(-0.17, 0.78, 0);
    this.legR = new THREE.Group(); this.legR.name = 'leg-right'; this.legR.position.set(0.17, 0.78, 0);
    this.visual.add(this.legL, this.legR);
    for (const leg of [this.legL, this.legR]) {
      this._mesh(leg, 0.27, 0.61, 0.29, 0, -0.305, 0, pants, 'leg');
      this._mesh(leg, 0.295, 0.17, 0.38, 0, -0.685, -0.04, boots, 'boot');
      this._mesh(leg, 0.30, 0.07, 0.31, 0, -0.565, 0, shirtDark, 'cuff');
    }
    this._mesh(this.visual, 0.60, 0.17, 0.36, 0, 0.81, 0, pants, 'hips');
    this._mesh(this.visual, 0.64, 0.085, 0.39, 0, 0.89, 0, packDark, 'belt');
    this._mesh(this.visual, 0.12, 0.11, 0.10, 0, 0.89, -0.235, accent, 'buckle');

    // ---- Upper body (pivot at the hips so it can lean and twist) ---------
    this.upper = new THREE.Group(); this.upper.name = 'upper-body'; this.upper.position.set(0, 0.82, 0);
    this.visual.add(this.upper);
    this._mesh(this.upper, 0.63, 0.68, 0.36, 0, 0.34, 0, shirt, 'torso');
    this._mesh(this.upper, 0.57, 0.13, 0.375, 0, 0.53, 0, shirtDark, 'chest-band');
    this._mesh(this.upper, 0.15, 0.14, 0.04, 0, 0.36, -0.195, accent, 'badge');
    this._mesh(this.upper, 0.39, 0.49, 0.20, 0, 0.35, 0.275, pack, 'backpack');
    this._mesh(this.upper, 0.41, 0.11, 0.215, 0, 0.58, 0.27, packDark, 'backpack-roll');
    this._mesh(this.upper, 0.08, 0.36, 0.035, -0.16, 0.34, 0.39, accent, 'pack-strap-l');
    this._mesh(this.upper, 0.08, 0.36, 0.035, 0.16, 0.34, 0.39, accent, 'pack-strap-r');

    // ---- Head and face ---------------------------------------------------
    this.head = new THREE.Group(); this.head.name = 'head'; this.head.position.set(0, 0.66, 0);
    this.head.rotation.order = 'YXZ';
    this.upper.add(this.head);
    this._mesh(this.head, 0.25, 0.12, 0.26, 0, 0.02, 0, skinShade, 'neck');
    this._mesh(this.head, 0.46, 0.43, 0.44, 0, 0.24, 0, skin, 'head-cube');
    // Hair cap, fringe and sideburns.
    this._mesh(this.head, 0.49, 0.11, 0.47, 0, 0.465, 0.005, hair, 'hair-top');
    this._mesh(this.head, 0.49, 0.12, 0.055, 0, 0.395, -0.215, hair, 'hair-fringe');
    this._mesh(this.head, 0.055, 0.25, 0.38, -0.238, 0.30, 0.03, hair, 'hair-side-l');
    this._mesh(this.head, 0.055, 0.25, 0.38, 0.238, 0.30, 0.03, hair, 'hair-side-r');
    this._mesh(this.head, 0.46, 0.25, 0.055, 0, 0.30, 0.222, hair, 'hair-back');
    // Friendly square eyes on the front (-Z).
    for (const side of [-1, 1]) {
      this._mesh(this.head, 0.115, 0.095, 0.028, side * 0.11, 0.265, -0.226, eyeWhite, 'eye-white');
      this._mesh(this.head, 0.055, 0.07, 0.032, side * 0.092, 0.255, -0.233, eyeDark, 'pupil');
      this._mesh(this.head, 0.13, 0.032, 0.035, side * 0.11, 0.355, -0.227, hair, 'eyebrow');
    }
    this._mesh(this.head, 0.085, 0.095, 0.075, 0, 0.195, -0.248, skinShade, 'nose');
    this._mesh(this.head, 0.15, 0.035, 0.028, 0, 0.105, -0.226, this._mat('#70443a', 0.95), 'mouth');

    // ---- Arms (pivot at the shoulders) ----------------------------------
    this.armL = new THREE.Group(); this.armL.name = 'arm-left'; this.armL.position.set(-0.435, 0.57, 0);
    this.armR = new THREE.Group(); this.armR.name = 'arm-right'; this.armR.position.set(0.435, 0.57, 0);
    this.upper.add(this.armL, this.armR);
    for (const arm of [this.armL, this.armR]) {
      this._mesh(arm, 0.21, 0.35, 0.25, 0, -0.17, 0, shirt, 'sleeve');
      this._mesh(arm, 0.215, 0.085, 0.26, 0, -0.365, 0, shirtDark, 'sleeve-cuff');
      this._mesh(arm, 0.18, 0.235, 0.22, 0, -0.50, 0, skin, 'forearm');
      this._mesh(arm, 0.195, 0.17, 0.235, 0, -0.655, -0.005, skinShade, 'hand');
      this._mesh(arm, 0.085, 0.13, 0.12, arm === this.armL ? 0.105 : -0.105, -0.60, -0.03, skin, 'thumb');
    }
    this.shoulderPadL = this._mesh(this.upper, 0.245, 0.10, 0.28, -0.435, 0.57, 0, accent, 'shoulder-l');
    this.shoulderPadR = this._mesh(this.upper, 0.245, 0.10, 0.28, 0.435, 0.57, 0, accent, 'shoulder-r');

    // ---- Held tool anchors and models -----------------------------------
    this.toolAnchorR = new THREE.Group(); this.toolAnchorR.name = 'tool-anchor-right';
    this.toolAnchorR.position.set(0, -0.62, -0.015);
    this.armR.add(this.toolAnchorR);
    this.toolAnchorL = new THREE.Group(); this.toolAnchorL.name = 'tool-anchor-left';
    this.toolAnchorL.position.set(0, -0.62, -0.015);
    this.armL.add(this.toolAnchorL);

    // Stone-tier tools reuse the metal silhouettes with stone heads and wooden
    // hafts; the rock is a lashed cobble; the torch adds a glowing ember and a
    // flame that is hidden until state.torchLit lights it. Everything stays
    // box-built from the shared BOX geometry like the rest of the avatar.
    const stone = this._mat('#938e84', 0.97, 0.02);
    const stoneLight = this._mat('#bcb5a6', 0.94, 0.0);
    const stoneDark = this._mat('#615d56', 0.98, 0.0);
    const torchCloth = this._mat('#b3925e', 0.95, 0.0);
    const torchCoal = new THREE.MeshStandardMaterial({ color: 0xff8a3a, roughness: 0.7, metalness: 0,
      emissive: new THREE.Color(0xff5a1a), emissiveIntensity: 0.35 });
    this._materials.push(torchCoal);
    this._torchEmberMat = torchCoal;
    const flameMat = new THREE.MeshBasicMaterial({ color: 0xffa62b, transparent: true, opacity: 0.9,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    const flameCoreMat = new THREE.MeshBasicMaterial({ color: 0xfff0a8, transparent: true, opacity: 0.95,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    this._materials.push(flameMat, flameCoreMat);

    this.tools = {};
    const mkTool = (id, name) => {
      const g = new THREE.Group(); g.name = name;
      this.toolAnchorR.add(g); g.visible = false; this.tools[id] = g; return g;
    };
    {
      const g = mkTool('axe', 'held-axe');
      this._mesh(g, 0.065, 0.68, 0.065, 0, 0.26, 0, woodLight, 'tool-handle');
      this._mesh(g, 0.105, 0.085, 0.09, 0, -0.065, 0, wood, 'tool-pommel');
      this._mesh(g, 0.14, 0.08, 0.085, 0, 0.58, 0, steelDark, 'tool-socket');
      this._mesh(g, 0.32, 0.22, 0.07, 0.15, 0.58, 0, steel, 'axe-head');
      this._mesh(g, 0.085, 0.31, 0.085, 0.335, 0.58, 0, steel, 'axe-edge');
      this._mesh(g, 0.15, 0.085, 0.105, -0.095, 0.58, 0, steel, 'axe-poll');
    }
    {
      const g = mkTool('pickaxe', 'held-pickaxe');
      this._mesh(g, 0.065, 0.68, 0.065, 0, 0.26, 0, woodLight, 'tool-handle');
      this._mesh(g, 0.105, 0.085, 0.09, 0, -0.065, 0, wood, 'tool-pommel');
      this._mesh(g, 0.14, 0.08, 0.085, 0, 0.58, 0, steelDark, 'tool-socket');
      this._mesh(g, 0.58, 0.09, 0.085, 0, 0.58, 0, steelDark, 'pickaxe-bar');
      this._mesh(g, 0.085, 0.30, 0.085, -0.28, 0.53, 0, steel, 'pickaxe-point-l');
      this._mesh(g, 0.085, 0.30, 0.085, 0.28, 0.53, 0, steel, 'pickaxe-point-r');
    }
    {
      const g = mkTool('stone_axe', 'held-stone-axe');
      this._mesh(g, 0.065, 0.68, 0.065, 0, 0.26, 0, wood, 'tool-handle');
      this._mesh(g, 0.105, 0.085, 0.09, 0, -0.065, 0, woodLight, 'tool-pommel');
      this._mesh(g, 0.14, 0.08, 0.085, 0, 0.58, 0, stoneDark, 'tool-socket');
      this._mesh(g, 0.32, 0.22, 0.075, 0.15, 0.58, 0, stone, 'stone-axe-head');
      this._mesh(g, 0.085, 0.31, 0.09, 0.335, 0.58, 0, stoneLight, 'stone-axe-edge');
      this._mesh(g, 0.15, 0.085, 0.105, -0.095, 0.58, 0, stoneDark, 'stone-axe-poll');
      this._mesh(g, 0.17, 0.055, 0.12, 0, 0.60, 0, packDark, 'stone-axe-lash');
    }
    {
      const g = mkTool('stone_pickaxe', 'held-stone-pickaxe');
      this._mesh(g, 0.065, 0.68, 0.065, 0, 0.26, 0, wood, 'tool-handle');
      this._mesh(g, 0.105, 0.085, 0.09, 0, -0.065, 0, woodLight, 'tool-pommel');
      this._mesh(g, 0.14, 0.08, 0.085, 0, 0.58, 0, stoneDark, 'tool-socket');
      this._mesh(g, 0.58, 0.095, 0.09, 0, 0.58, 0, stoneDark, 'stone-pickaxe-bar');
      this._mesh(g, 0.10, 0.30, 0.095, -0.28, 0.535, 0, stoneLight, 'stone-pickaxe-point-l');
      this._mesh(g, 0.10, 0.30, 0.095, 0.28, 0.535, 0, stoneLight, 'stone-pickaxe-point-r');
      this._mesh(g, 0.17, 0.055, 0.125, 0, 0.60, 0, packDark, 'stone-pickaxe-lash');
    }
    {
      const g = mkTool('rock', 'held-rock');
      // Bare hand stone (no haft): a chunky cobble centred just above the
      // palm anchor with a cord wrap and two chipped faces.
      const head = this._mesh(g, 0.28, 0.24, 0.26, 0.0, 0.09, -0.02, stone, 'rock-head');
      head.rotation.set(0.18, 0.35, -0.22);
      const chipA = this._mesh(g, 0.17, 0.13, 0.16, -0.11, 0.03, 0.05, stoneLight, 'rock-chip-a');
      chipA.rotation.set(-0.2, 0.5, 0.35);
      const chipB = this._mesh(g, 0.14, 0.12, 0.15, 0.125, 0.14, 0.02, stoneDark, 'rock-chip-b');
      chipB.rotation.set(0.3, -0.4, 0.2);
      const cord = this._mesh(g, 0.06, 0.13, 0.31, 0.0, -0.015, 0.0, packDark, 'rock-cord-wrap');
      cord.rotation.set(0.2, 0.25, 0.35);
    }
    {
      const g = mkTool('torch', 'held-torch');
      this._mesh(g, 0.075, 0.74, 0.075, 0, 0.2, 0, woodLight, 'torch-handle');
      this._mesh(g, 0.095, 0.2, 0.095, 0, 0.0, 0, packDark, 'torch-grip-wrap');
      this._mesh(g, 0.10, 0.045, 0.10, 0, 0.13, 0, wood, 'torch-grip-band');
      const wrap = this._mesh(g, 0.165, 0.17, 0.165, 0, 0.6, 0, torchCloth, 'torch-cloth-head');
      wrap.rotation.y = 0.35;
      const wrapTop = this._mesh(g, 0.14, 0.1, 0.14, 0.01, 0.69, 0.01, pack, 'torch-cloth-top');
      wrapTop.rotation.set(0.1, -0.3, 0.08);
      this._mesh(g, 0.105, 0.075, 0.105, 0, 0.745, 0, torchCoal, 'torch-ember');
      // Additive flame tongue + pale core, hidden until the torch is lit.
      this.torchFlame = new THREE.Group(); this.torchFlame.name = 'torch-flame';
      this.torchFlame.position.set(0, 0.80, 0);
      g.add(this.torchFlame);
      const fOuter = new THREE.Mesh(BOX, flameMat);
      fOuter.name = 'torch-flame-outer';
      fOuter.scale.set(0.12, 0.22, 0.12); fOuter.position.set(0, 0.075, 0); fOuter.rotation.set(0.12, 0.5, 0.08);
      this.torchFlame.add(fOuter);
      const fCore = new THREE.Mesh(BOX, flameCoreMat);
      fCore.name = 'torch-flame-core';
      fCore.scale.set(0.07, 0.13, 0.07); fCore.position.set(0, 0.045, 0.012); fCore.rotation.set(0.08, 0.3, -0.05);
      this.torchFlame.add(fCore);
      this.torchFlame.visible = false;
      this.torchTip = new THREE.Object3D(); this.torchTip.name = 'torch-light-tip';
      this.torchTip.position.set(0, 0.86, 0);
      g.add(this.torchTip);
    }

    // Bow: blocky three-segment arc, live string and a nocked arrow.
    this.bow = new THREE.Group(); this.bow.name = 'held-bow';
    this.toolAnchorL.add(this.bow);
    this._mesh(this.bow, 0.07, 0.25, 0.085, 0, 0, 0, wood, 'bow-grip');
    this._mesh(this.bow, 0.058, 0.36, 0.065, 0, 0.28, 0.045, woodLight, 'bow-limb-upper').rotation.x = 0.30;
    this._mesh(this.bow, 0.058, 0.36, 0.065, 0, -0.28, 0.045, woodLight, 'bow-limb-lower').rotation.x = -0.30;
    this._mesh(this.bow, 0.045, 0.09, 0.07, 0, 0.545, 0.10, steelDark, 'bow-tip-upper');
    this._mesh(this.bow, 0.045, 0.09, 0.07, 0, -0.545, 0.10, steelDark, 'bow-tip-lower');
    this._stringGeo = new THREE.BufferGeometry();
    this._stringGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(9), 3));
    this.bowString = new THREE.Line(this._stringGeo, new THREE.LineBasicMaterial({ color: 0xe8dfc4, fog: false }));
    this.bowString.name = 'bow-string';
    this.bowString.frustumCulled = false;
    this.bow.add(this.bowString);
    this.bowArrow = new THREE.Group(); this.bowArrow.name = 'nocked-arrow';
    this.bow.add(this.bowArrow);
    this._mesh(this.bowArrow, 0.028, 0.028, 0.78, 0, 0, -0.17, woodLight, 'bow-arrow-shaft');
    this._mesh(this.bowArrow, 0.075, 0.075, 0.13, 0, 0, -0.59, steel, 'bow-arrow-head');
    this._mesh(this.bowArrow, 0.10, 0.035, 0.13, 0, 0, 0.15, fletch, 'bow-arrow-fletch-a');
    this._mesh(this.bowArrow, 0.035, 0.10, 0.13, 0, 0, 0.15, fletch, 'bow-arrow-fletch-b');
    this.bowArrow.visible = false;
    this.bow.visible = false;
    this._setString(0);

    // ---- Third-person firearm hold ---------------------------------------
    // The authored GLBs are cloned lazily only for an avatar that actually
    // equips one. The anchor belongs to the upper torso; both arms reach for
    // its grip/fore-end and the whole rig recoils as a damped spring per shot.
    this.gunAnchor = new THREE.Group();
    this.gunAnchor.name = 'gun-hold-anchor';
    this.gunAnchor.visible = false;
    this.upper.add(this.gunAnchor);
    this.guns = {};

    this.setName(name);
    this.setTool('');
    this._updateMeshes = true;
  }

  _mat(color, roughness = 0.9, metalness = 0) {
    const m = new THREE.MeshStandardMaterial({ color, roughness, metalness });
    this._materials.push(m);
    return m;
  }

  _mesh(parent, w, h, d, x, y, z, mat, name) {
    const mesh = new THREE.Mesh(BOX, mat);
    mesh.name = name || '';
    mesh.scale.set(w, h, d);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  }

  setName(name) {
    this._name = String(name || 'Player').slice(0, 24);
    this.root.userData.playerName = this._name;
    if (this.nameSprite) {
      this.root.remove(this.nameSprite);
      if (this._nameMat) { this._nameMat.map?.dispose(); this._nameMat.dispose(); }
      this.nameSprite = null;
    }
    const cv = document.createElement('canvas');
    cv.width = 512; cv.height = 112;
    const ctx = cv.getContext('2d');
    let font = 54;
    ctx.font = '800 ' + font + 'px system-ui, -apple-system, "Segoe UI", sans-serif';
    while (ctx.measureText(this._name).width > 410 && font > 30) {
      font -= 2;
      ctx.font = '800 ' + font + 'px system-ui, -apple-system, "Segoe UI", sans-serif';
    }
    const textW = ctx.measureText(this._name).width;
    const pillW = clamp(textW + 92, 190, 500), x0 = (512 - pillW) / 2;
    ctx.clearRect(0, 0, 512, 112);
    ctx.fillStyle = 'rgba(13, 19, 27, 0.80)';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x0, 11, pillW, 90, 34);
    else ctx.rect(x0, 11, pillW, 90);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.22)'; ctx.lineWidth = 3; ctx.stroke();
    ctx.fillStyle = this.color;
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(x0 + 15, 28, 14, 56, 7);
    else ctx.rect(x0 + 15, 28, 14, 56);
    ctx.fill();
    ctx.fillStyle = '#fff7e8';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.shadowColor = 'rgba(0,0,0,0.65)'; ctx.shadowBlur = 7; ctx.shadowOffsetY = 2;
    ctx.fillText(this._name, 256 + 8, 59);
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, fog: false });
    this._nameMat = mat;
    const sprite = new THREE.Sprite(mat);
    sprite.name = 'player-name-tag';
    sprite.scale.set(1.95, 0.43, 1);
    sprite.position.set(0, 2.27, 0);
    sprite.renderOrder = 100;
    this.root.add(sprite);
    this.nameSprite = sprite;
  }

  _makeGunModel(id) {
    const library = globalThis.gunModels;
    const view = REMOTE_GUN_VIEWS[id];
    if (!view || !library || typeof library.create !== 'function') return null;
    try {
      const model = library.create(id);
      model.name = 'remote-held-' + id;
      model.scale.setScalar(REMOTE_GUN_SCALE);
      model.rotation.set(0, view.yaw, 0);
      // Baseline local pose for optional per-item world tuning in Pose Editor.
      // Kept on the model so tuned offsets never compound frame to frame.
      model.userData.remoteHeldBase = {
        pos: model.position.toArray(), rot: model.rotation.toArray().slice(0, 3), scale: model.scale.x,
      };
      model.userData.remoteHeldGun = true;
      model.userData.remoteWeapon = id;
      // A cheap empty marker keeps remote muzzle effects at the true authored
      // muzzle socket even while the held gun recoils/pitches with its owner.
      const marker = new THREE.Object3D();
      marker.name = 'gun-muzzle-world';
      marker.position.copy(library.info(id).sockets.muzzle);
      model.add(marker);
      this.gunAnchor.add(model);
      this.guns[id] = model;
      return model;
    } catch (e) { return null; }
  }

  // Called from the replicated gun:fire event. Starts one damped world-model
  // recoil spring kick; repeated Uzi events accumulate naturally.
  fireGun(weapon, event = {}) {
    const id = weapon === 'rifle' || weapon === 'uzi' ? weapon : null;
    if (!id) return false;
    if (!this.guns[id]) this._makeGunModel(id);
    if (!this.guns[id]) return false;
    if (this._tool !== id) this.setTool(id);
    this._gunKickVel += id === 'rifle' ? 288 : 186;
    this._gunShots++;
    this._gunLastShot = { weapon: id, shotId: event.shotId == null ? null : event.shotId, at: performance.now() };
    return true;
  }

  getHeldGunMuzzleWorld(target = new THREE.Vector3()) {
    const id = this._tool === 'rifle' || this._tool === 'uzi' ? this._tool : null;
    const model = id ? this.guns[id] : null;
    const marker = model ? model.getObjectByName('gun-muzzle-world') : null;
    if (!marker) return null;
    return marker.getWorldPosition(target);
  }

  // Build and mount a held prop for a canonical item that has no native
  // BlockyPlayer box model. The Stage-17b hook (DustWorldItemTuning.build)
  // returns a cloned, grip-centred group from the shared held-item builders.
  // It joins this.tools so visibility, the right-hand anchor transform and the
  // existing DustWorldItemTuning offset path apply exactly as for native tools.
  _makeHeldItemModel(id) {
    if (this.tools[id]) return this.tools[id];
    const hook = globalThis.DustWorldItemTuning;
    let model = null;
    try { model = hook && typeof hook.build === 'function' ? hook.build(id) : null; } catch (e) { model = null; }
    if (!model) return null;
    model.name = 'world-held-' + id;
    model.visible = false;
    this.toolAnchorR.add(model);
    this.tools[id] = model;
    return model;
  }

  setTool(tool) {
    // Accept every canonical holdable item, not just the native prop list.
    let id = isWorldHoldableId(tool) ? tool : '';
    if ((id === 'rifle' || id === 'uzi') && !this.guns[id]) this._makeGunModel(id);
    if ((id === 'rifle' || id === 'uzi') && !this.guns[id]) id = '';
    // Non-native canonical items borrow the real shared held-item model; an
    // item with no model is treated as not held (never shown as a placeholder).
    if (id && id !== 'bow' && id !== 'rifle' && id !== 'uzi' && !this.tools[id] && !this._makeHeldItemModel(id)) id = '';
    this._tool = id;
    this.root.userData.tool = id || null;
    for (const [name, model] of Object.entries(this.tools)) model.visible = id === name;
    this.bow.visible = id === 'bow';
    if (id !== 'bow') this.bowArrow.visible = false;
    for (const [name, model] of Object.entries(this.guns)) model.visible = name === id;
    const gunActive = id === 'rifle' || id === 'uzi';
    this.gunAnchor.visible = gunActive;
    if (gunActive) {
      const view = REMOTE_GUN_VIEWS[id];
      this.gunAnchor.position.fromArray(view.pos);
      this.gunAnchor.rotation.set(0, 0, 0);
    }
    // Equipping the torch or switching away always starts unlit; the replicated
    // state.torchLit then drives it on in update() while the torch stays held.
    this.setTorchLit(false);
  }

  // Lit state for the held torch: toggles the additive flame and warms the
  // ember material. Anything other than the torch being held forces it off.
  setTorchLit(on) {
    const next = on === true && this._tool === 'torch';
    this._torchLit = next;
    if (this.torchFlame) this.torchFlame.visible = next;
    if (this._torchEmberMat) {
      this._torchEmberMat.emissiveIntensity = next ? 1.9 : 0.35;
      this._torchEmberMat.color.setHex(next ? 0xffa040 : 0xff8a3a);
    }
    this.root.userData.torchLit = next;
    return next;
  }

  get torchLit() { return !!this._torchLit; }

  // World position of the held torch's burning tip, used by the torch light
  // pool for remote players. Returns null unless the torch is the held item.
  getTorchTipWorld(target = new THREE.Vector3()) {
    if (this._tool !== 'torch') return null;
    const tip = this.torchTip || (this.tools && this.tools.torch);
    if (!tip) return null;
    this.root.updateMatrixWorld(true);
    return tip.getWorldPosition(target);
  }

  getTorchLightWorldPosition(target) {
    return this.getTorchTipWorld(target);
  }

  _setString(draw) {
    const arr = this._stringGeo.attributes.position.array;
    const nockZ = 0.125 + draw * 0.30;
    arr[0] = 0; arr[1] = 0.555; arr[2] = 0.10;
    arr[3] = 0; arr[4] = 0; arr[5] = nockZ;
    arr[6] = 0; arr[7] = -0.555; arr[8] = 0.10;
    this._stringGeo.attributes.position.needsUpdate = true;
  }

  // Optional per-item tuning supplied by the Pose Editor stage. It runs after
  // all built-in procedural motion, so stock behaviour is byte-for-byte
  // unchanged when no hook/tuning exists and offsets layer over animations.
  _applyHeldTuning(state = {}) {
    const hook = globalThis.DustWorldItemTuning;
    if (!hook || typeof hook.resolve !== 'function' || !this._tool) return;
    let tune = null;
    try { tune = hook.resolve(this._tool, state); } catch (e) { return; }
    if (!tune) return;
    const off = Array.isArray(tune.off) && tune.off.length === 3 ? tune.off : [0, 0, 0];
    const rot = Array.isArray(tune.rot) && tune.rot.length === 3 ? tune.rot : [0, 0, 0];
    const scl = Array.isArray(tune.scale) && tune.scale.length === 3 ? tune.scale : [1, 1, 1];
    const id = this._tool;
    if (this.tools[id]) {
      const g = this.tools[id];
      if (!g) return;
      g.position.fromArray(off);
      g.rotation.set(rot[0], rot[1], rot[2]);
      g.scale.set(scl[0], scl[1], scl[2]);
    } else if (id === 'bow') {
      // Bow.rotation carries the procedural pose this frame; add onto it.
      this.bow.position.fromArray(off);
      this.bow.rotation.x += rot[0]; this.bow.rotation.y += rot[1]; this.bow.rotation.z += rot[2];
      this.bow.scale.set(scl[0], scl[1], scl[2]);
    } else if (id === 'rifle' || id === 'uzi') {
      const model = this.guns[id];
      const base = model && model.userData.remoteHeldBase;
      if (!model || !base) return;
      model.position.set(base.pos[0] + off[0], base.pos[1] + off[1], base.pos[2] + off[2]);
      model.rotation.set(base.rot[0] + rot[0], base.rot[1] + rot[1], base.rot[2] + rot[2]);
      model.scale.set(base.scale * scl[0], base.scale * scl[1], base.scale * scl[2]);
    }
  }

  update(dt, state = {}) {
    dt = clamp(finite(dt, 0), 0, 0.1);
    this._time += dt;
    // World-model firearm spring. It runs whenever a gun is held; the two
    // weapons share stiffness/damping but Rifle's impulse is noticeably larger.
    let gunKick = 0;
    if (this._tool === 'rifle' || this._tool === 'uzi') {
      let remain = dt;
      while (remain > 1e-9) {
        const h = Math.min(remain, 0.008); remain -= h;
        this._gunKickVel += (-1800 * this._gunKick - 48 * this._gunKickVel) * h;
        this._gunKick += this._gunKickVel * h;
      }
      if (Math.abs(this._gunKick) < 1e-5 && Math.abs(this._gunKickVel) < 1e-5) { this._gunKick = 0; this._gunKickVel = 0; }
      gunKick = this._gunKick;
    } else { this._gunKick = 0; this._gunKickVel = 0; }
    if (Number.isFinite(state.x) && Number.isFinite(state.y) && Number.isFinite(state.z)) {
      this.root.position.set(state.x, state.y, state.z);
    }
    const bodyYaw = finite(state.yaw, this.root.rotation.y);
    this.root.rotation.y = bodyYaw;
    const wantTool = state.tool || '';
    if (wantTool !== this._tool) this.setTool(wantTool);
    // Replicated torch state: the owner publishes torchLit only while the
    // torch is actually held; anything else (or no flag) forces it off.
    const wantTorchLit = this._tool === 'torch' && state.torchLit === true;
    if (wantTorchLit !== !!this._torchLit) this.setTorchLit(wantTorchLit);
    if (this._tool !== 'torch' && this._torchLit) this.setTorchLit(false);

    const speed = Math.max(0, finite(state.speed, state.moving ? WALK_REF : 0));
    const moving = !!state.moving || speed > 0.15;
    const speedN = clamp(speed / WALK_REF, 0, 1.4);
    const targetMove = moving ? Math.min(1, Math.max(0.3, speedN)) : 0;
    this._move += (targetMove - this._move) * (1 - Math.exp(-dt * 11));
    this._sprint += ((state.sprinting ? 1 : 0) - this._sprint) * (1 - Math.exp(-dt * 8));
    if (this._move < 0.002) this._move = 0;
    let rate = (8.4 + 5.0 * this._sprint) * (moving ? 1 : 0);
    if (moving && (state.sprinting || speed > WALK_REF * 1.12)) rate = 13.4;
    this._phase += dt * rate * (moving ? 1 : 0);
    // Keep the stride phase bounded without visible jumps (period 2*pi).
    if (this._phase > Math.PI * 2000) this._phase -= Math.PI * 2000;

    const move = this._move;
    const stride = Math.sin(this._phase) * 0.72 * move;
    const idle = Math.sin(this._time * 1.8 + this._seed) * 0.01;

    let legLx = stride, legRx = -stride;
    let armLx = -stride * 0.58, armRx = stride * 0.58;
    let armLz = -0.06, armRz = 0.06;
    let armLrotY = 0, armRrotY = 0;
    let upperX = -0.085 * this._sprint * move;
    let upperY = stride * 0.055;
    let upperZ = Math.sin(this._phase) * 0.018 * move;
    let bob = Math.abs(Math.sin(this._phase)) * 0.045 * move + idle;
    let leanExtra = 0;

    // Pose the whole airborne tuck through a persistent 0..1 blend. Each
    // frame starts again from the current stride pose, so accumulating the
    // easing directly into legLx/etc. only reached a small fraction of the
    // tuck at high frame rates. Keeping the eased amount on the avatar makes
    // it grow over successive airborne frames and ease back out after landing.
    const airTarget = state.onGround === false ? 1 : 0;
    this._airborneBlend += (airTarget - this._airborneBlend) * (1 - Math.exp(-dt * 12));
    if (this._airborneBlend < 0.002) this._airborneBlend = 0;
    if (this._airborneBlend > 0.998) this._airborneBlend = 1;
    if (this._airborneBlend > 0) {
      const a = this._airborneBlend;
      legLx += (0.36 - legLx) * a; legRx += (-0.30 - legRx) * a;
      armLx += (-0.42 - armLx) * a; armRx += (-0.32 - armRx) * a;
      armLz += (-0.34 - armLz) * a; armRz += (0.34 - armRz) * a;
      bob += (0.025 - bob) * a;
    }

    if (this._tool === 'bow') {
      const bow = state.bow || {};
      const targetDraw = bow.drawing ? clamp(finite(bow.drawT, 0) / BOW_DRAW_TIME, 0, 1) : 0;
      this._bowDraw += (targetDraw - this._bowDraw) * (1 - Math.exp(-dt * 17));
      if (this._bowDraw < 0.004) this._bowDraw = 0;
      const d = bow.ready ? Math.max(this._bowDraw, 0.94) : this._bowDraw;
      // Left arm raises the bow; right hand reaches to the string and pulls.
      armLx = 0.42 + 0.96 * d + stride * 0.10;
      armLz = -0.06 + 0.13 * d;
      armLrotY = 0;
      armRx = 0.30 + 0.62 * d + stride * 0.16;
      armRz = 0.06 - 0.49 * d;
      armRrotY = -0.35 * d;
      upperY = stride * 0.035 - 0.12 * d;
      upperX = -0.085 * this._sprint * move - 0.025 * d;
      this.bowArrow.visible = d > 0.02;
      if (this.bowArrow.visible) this.bowArrow.position.z = 0.10 + d * 0.10;
      this._setString(d);
      this.bow.rotation.x = -armLx + 0.05;
      this.bow.rotation.z = -armLz;
      this.bow.rotation.y = -0.48;
    } else {
      this._bowDraw += (0 - this._bowDraw) * (1 - Math.exp(-dt * 14));
      this.bowArrow.visible = false;
      this._setString(this._bowDraw);
      this.bow.rotation.x = 0; this.bow.rotation.z = 0; this.bow.rotation.y = 0;
    }

    const gunHeld = (this._tool === 'rifle' || this._tool === 'uzi') && !!this.guns[this._tool];
    if (gunHeld) {
      // Both arms present the gun from the chest. Right hand supports the grip,
      // left arm crosses slightly to the fore-end. Recoil travels back through
      // the shoulders while the anchor pitches muzzle-up below.
      const aimPitch = clamp(finite(state.pitch, 0), -1.35, 1.35);
      armRx = 1.035 + aimPitch * 0.48 + stride * 0.045 + gunKick * 0.105;
      armRz = -0.52;
      armRrotY = 0.02;
      armLx = 1.065 + aimPitch * 0.46 - stride * 0.035 + gunKick * 0.090;
      armLz = 0.64;
      armLrotY = -0.04;
      upperX -= aimPitch * 0.065;
    }

    const swing = state.swing;
    // Every shared tool (metal/stone axe + pickaxe, the rock and the hammer)
    // swings the same arm arc; family membership comes from DustRules.
    if (swing && isToolSwingId(swing.tool) && swing.t > 0) {
      const u = clamp(finite(swing.t, 0), 0, 1);
      const rest = armRx;
      let sx, twist, lean;
      if (u < 0.28) {
        const t = easeOut(u / 0.28);
        sx = rest + (-2.38 - rest) * t; twist = -0.30 * t; lean = -0.035 * t;
      } else if (u < 0.52) {
        const t = smooth((u - 0.28) / 0.24);
        sx = -2.38 + (0.98 + 2.38) * t; twist = -0.30 + 0.62 * t; lean = -0.035 + 0.235 * t;
      } else if (u < 0.72) {
        const t = easeOut((u - 0.52) / 0.20);
        sx = 0.98 + (0.42 - 0.98) * t; twist = 0.32 - 0.10 * t; lean = 0.20 - 0.07 * t;
      } else {
        const t = smooth((u - 0.72) / 0.28);
        sx = 0.42 + (rest - 0.42) * t; twist = 0.22 * (1 - t); lean = 0.13 * (1 - t);
      }
      armRx = sx; armRz = 0.06 + 0.11 * Math.sin(Math.PI * u);
      upperY += twist; upperX += lean; leanExtra = lean;
      bob += 0.05 * Math.sin(Math.PI * clamp((u - 0.28) / 0.5, 0, 1));
    }
    // Non-tool items without an authored hold animation (materials, food,
    // medical, ammo, deployables, ...) are cradled in front of the right hip:
    // raising the right arm forward keeps their real world model readable
    // instead of hidden behind the hanging hand. Native tools keep their own
    // rest/swing pose and hammer still uses the shared tool swing.
    const carryItem = !!this._tool && BLOCKY_NATIVE_HOLD_IDS.indexOf(this._tool) === -1 && !isToolSwingId(this._tool);
    if (carryItem) {
      armRx = 0.86 + stride * 0.18;
      armRz = -0.20;
      armRrotY = -0.12;
      upperX -= 0.035;
    }

    this.legL.rotation.x = legLx;
    this.legR.rotation.x = legRx;
    this.armL.rotation.set(armLx, armLrotY, armLz);
    this.armR.rotation.set(armRx, armRrotY, armRz);
    // Counter-rotate the hand's tool mount in X so the axe/pickaxe stays
    // readable (handle near-upright, head outward) through windup and strike.
    this.toolAnchorR.rotation.set(-0.22 - armRx * 0.72, 0.08, -0.40);
    this.upper.rotation.set(upperX, upperY, upperZ);
    if (gunHeld) {
      const view = REMOTE_GUN_VIEWS[this._tool];
      const look = clamp(wrapPi(finite(state.headYaw, bodyYaw) - bodyYaw), -2.6, 2.6);
      this.gunAnchor.position.set(view.pos[0], view.pos[1] + gunKick * 0.011, view.pos[2] + gunKick * 0.060);
      this.gunAnchor.rotation.x = clamp(finite(state.pitch, 0), -1.35, 1.35) + gunKick * 0.135;
      this.gunAnchor.rotation.y = look;
      this.gunAnchor.rotation.z = gunKick * -0.030;
      this.root.userData.gunInHand = this._tool;
      this.root.userData.gunKick = gunKick;
    } else {
      this.root.userData.gunInHand = null;
      this.root.userData.gunKick = 0;
    }
    this.visual.position.y = bob;
    // Small shoulder pads follow arm swing a little, selling the blocky toy look.
    this.shoulderPadL.position.z = Math.sin(this.armL.rotation.x) * 0.055;
    this.shoulderPadR.position.z = Math.sin(this.armR.rotation.x) * 0.055;

    // Head looks where the player is actually looking, independent of body yaw.
    const look = clamp(wrapPi(finite(state.headYaw, bodyYaw) - bodyYaw), -2.6, 2.6);
    this.head.rotation.y = look - upperY;
    this.head.rotation.x = clamp(finite(state.pitch, 0), -1.35, 1.35) * 0.9 - leanExtra * 0.5;
    this._applyHeldTuning(state);
    this.root.userData.animation = {
      moving, movingBlend: this._move, sprintBlend: this._sprint,
      phase: this._phase, legLeft: this.legL.rotation.x, legRight: this.legR.rotation.x,
      armLeft: this.armL.rotation.x, armRight: this.armR.rotation.x,
      tool: this._tool || null, gunInHand: gunHeld ? this._tool : null, gunKick: gunHeld ? gunKick : 0,
      gunShots: this._gunShots, gunLastShot: this._gunLastShot ? { ...this._gunLastShot } : null,
      swing: swing ? { tool: swing.tool, t: swing.t } : null,
      torchLit: this._tool === 'torch' && !!this._torchLit,
      bowDraw: this._bowDraw, airborne: state.onGround === false, airBlend: this._airborneBlend,
    };
  }

  dispose() {
    if (this.root.parent) this.root.parent.remove(this.root);
    if (this.nameSprite && this._nameMat) {
      this._nameMat.map?.dispose(); this._nameMat.dispose();
    }
    this._stringGeo?.dispose();
    this.bowString?.material?.dispose();
    for (const m of this._materials) m.dispose();
    this._materials.length = 0;
  }
}
