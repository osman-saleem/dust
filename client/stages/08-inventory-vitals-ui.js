'use strict';
// Dust client stage: Default inventory/factory, slots/chat/vitals HUD, damage-death-respawn flow and Escape options dialog.
// Loaded in manifest order by client/boot.js as a classic script so stages share
// the same global lexical environment. See client/README.md before editing.
// ---- Inventory state ----
const INV_COLS = 6;
const INV_ROWS = 5;
const HOTBAR_ROW = 4;
const HOTBAR_START = INV_COLS * HOTBAR_ROW; // 24
// One authoritative definition for both a fresh join and a death respawn.
// Always return new stack objects so later pickups/loot never mutate defaults.
function makeDefaultInventory() {
  const fresh = new Array(INV_COLS * INV_ROWS).fill(null);
  fresh[HOTBAR_START] = { id: 'axe', count: 1 }; // hotbar 1
  fresh[HOTBAR_START + 1] = { id: 'build_plan', count: 1 }; // hotbar 2, never consumed
  fresh[HOTBAR_START + 2] = { id: 'bow', count: 1 }; // hotbar 3
  fresh[HOTBAR_START + 3] = { id: 'arrow', count: 40 }; // hotbar 4, starting ammunition
  fresh[HOTBAR_START + 4] = { id: 'pickaxe', count: 1 }; // hotbar 5
  fresh[HOTBAR_START + 5] = { id: 'door', count: 3 }; // hotbar 6
  fresh[0] = { id: 'ladder', count: 5 }; // first upper slot
  fresh[1] = { id: 'furnace', count: 6 }; // second upper slot
  fresh[2] = { id: 'code_lock', count: 3 }; // third upper slot: door code locks
  fresh[3] = { id: 'rifle', count: 1 }; // upper row: semi-auto Rifle (16-round magazine)
  fresh[4] = { id: 'uzi', count: 1 }; // upper row: automatic Uzi (30-round magazine)
  fresh[5] = { id: 'rifle_bullets', count: 128 }; // one full Rifle ammunition stack
  fresh[6] = { id: '9mm_bullets', count: 128 }; // one full 9mm ammunition stack
  fresh[7] = { id: 'chest', count: 3 }; // deployable 6x8 storage
  fresh[8] = { id: 'small_chest', count: 3 }; // deployable 6x3 storage
  // Unequipped starter clothing. The character begins wearing only underwear;
  // drag these into the EQUIPMENT panel (or call the operator debug API).
  fresh[9] = { id: 'field_shirt', count: 1 };
  fresh[10] = { id: 'field_jacket', count: 1 };
  fresh[11] = { id: 'cargo_trousers', count: 1 };
  fresh[12] = { id: 'field_boots', count: 1 };
  fresh[13] = { id: 'chest_rig', count: 1 };
  return fresh;
}
const inv = makeDefaultInventory();
let selected = 0; // selected hotbar index, 0..5
let invOpen = false;
let craftOpen = false; // Q crafting menu (stage 08a); movement keys stay live while it is open
let furnaceOpen = false;   // clay furnace workbench dialog is open
let furnaceOpenRec = null; // the placed furnace record its slots edit
let furnaceRadialOpen = false; // hold-E two-choice radial on a furnace
let furnaceRadialHi = -1;
let furnaceRadialRec = null;
let furnaceHold = null; // { rec, t, active, down } while E is held on a furnace
let codePadOpen = false;         // full-screen blurred numpad modal for a code lock
let codePadDoorRec = null;       // door whose attached lock owns the open numpad
let codePadMode = 'authorize';   // 'set' (green unlocked door) or 'authorize' (locked door)
let codePadEntry = '';           // digits typed so far (0..4)
let codePadNoticeText = '';
let codeLockRadialOpen = false;  // hold-E radial on a door-mounted code lock
let codeLockRadialHi = -1;
let codeLockRadialDoor = null;
let codeLockRadialLayout = [];   // active { action, angle, el } choices for this state
let codeLockHold = null;         // { door, t, active, down } while E is held on a lock
let backpackOpen = false; // dead player's lootable storage dialog is open
let backpackOpenRec = null;
let chestOpen = false; // deployable chest/small-chest storage grid is open
let chestOpenRec = null; // the placed chest record whose slots are shown

const upperEl = document.getElementById('inv-upper');
const hotbarEl = document.getElementById('hotbar');
const titleEl = document.getElementById('inv-title');
const pickupEl = document.getElementById('pickup');
const ghostEl = document.getElementById('drag-ghost');
const slotEls = [];

const countEls = [];
const reloadPieEls = []; // six home-slot radial reload indicators, indexed by hotbar position

function buildSlots() {
  for (let i = 0; i < INV_COLS * INV_ROWS; i++) {
    const el = document.createElement('div');
    el.className = 'slot';
    el.dataset.slot = String(i);
    const cnt = document.createElement('span');
    cnt.className = 'count';
    el.appendChild(cnt);
    if (i >= HOTBAR_START) {
      // Home slots no longer print their 1–6 key number. During a reload this
      // slot instead hosts the remaining-time pie on top of the held gun.
      const pie = document.createElement('span');
      pie.className = 'reload-pie'; pie.setAttribute('aria-hidden', 'true');
      el.appendChild(pie); reloadPieEls.push(pie);
    }
    el.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      if (i >= HOTBAR_START) selectHotbar(i - HOTBAR_START);
      if ((invOpen || furnaceOpen || backpackOpen || chestOpen) && inv[i]) startDrag(i);
    });
    (i < HOTBAR_START ? upperEl : hotbarEl).appendChild(el);
    slotEls.push(el);
    countEls.push(cnt);
  }
}
buildSlots();

function renderSlots() {
  for (let i = 0; i < slotEls.length; i++) {
    const el = slotEls[i];
    const item = inv[i];
    el.style.backgroundImage = item ? 'url("' + ITEMS[item.id].iconUrl + '")' : '';
    // Firearms show loaded rounds (not stack count) beside their hotbar icon.
    // The provider is installed by stage17a after the gun state exists; early
    // inventory-only renders before that simply have no ammunition badge.
    const loaded = item && i >= HOTBAR_START && typeof window.gunMagazineForSlot === 'function' ? window.gunMagazineForSlot(item.id) : null;
    if (loaded !== null && loaded !== undefined) {
      countEls[i].textContent = String(loaded);
      countEls[i].classList.add('ammo-count');
      countEls[i].classList.toggle('empty', loaded === 0);
      el.classList.add('ammo-slot'); el.dataset.ammo = String(loaded);
    } else {
      countEls[i].textContent = item && item.count > 1 ? 'x' + item.count : '';
      countEls[i].classList.remove('ammo-count', 'empty');
      el.classList.remove('ammo-slot'); delete el.dataset.ammo;
    }
    // /give stacks may exceed the normal four-digit count. Keep their exact
    // number visible inside the tile by shrinking only unusually long labels.
    const label = countEls[i].textContent || '';
    countEls[i].style.removeProperty('font-size');
    if (label.length > 6 && !countEls[i].classList.contains('ammo-count')) {
      countEls[i].style.fontSize = Math.max(7.5, Math.min(22, 78 / (label.length * 0.62))).toFixed(2) + 'px';
    }
    el.classList.toggle('sel', i >= HOTBAR_START && i - HOTBAR_START === selected);
  }
}

// Total units of one item that can be added without spilling. Foraging must
// check this before granting: a full pack leaves the bush in the ground.
function inventoryRoomFor(id, count) {
  const max = (ITEMS[id] && ITEMS[id].stack) || 1;
  let room = 0;
  for (const s of inv) room += s ? (s.id === id ? Math.max(0, max - s.count) : 0) : max;
  return count === undefined ? room : room >= count;
}

// Adds items to the inventory, stacking onto a slot of the same id first.
// Returns the slot the stack went into, or -1 if nothing fits.
function addItem(id, count) {
  const max = ITEMS[id].stack || 1;
  for (let i = 0; i < inv.length && count > 0; i++) {
    const it = inv[i];
    if (it && it.id === id && it.count < max) {
      const add = Math.min(count, max - it.count);
      it.count += add;
      count -= add;
      if (count <= 0) { renderSlots(); return i; }
    }
  }
  while (count > 0) {
    // Hotbar slots fill first so freshly gathered items are visible at a glance.
    let free = -1;
    for (let i = HOTBAR_START; i < inv.length; i++) {
      if (inv[i] === null) { free = i; break; }
    }
    if (free < 0) free = inv.indexOf(null);
    if (free < 0) return -1;
    const add = Math.min(count, max);
    inv[free] = { id, count: add };
    count -= add;
    if (count <= 0) { renderSlots(); return free; }
  }
  return -1; // unreachable: every unit placed above
}

// ---- Shared text chat ---------------------------------------------------
// T opens a one-line chat input (releasing pointer lock to type). Enter sends
// the message and closes the chat; Tab closes/discards it. Both close paths
// call requestLock(), so the hidden cursor immediately belongs to camera look
// again (or enters the soft-lock grace if the browser momentarily refuses the
// native lock). Every message is rendered with textContent, never innerHTML.
let chatOpen = false;
let chatLocalSeq = 0;
const chatMessages = [];
const chatEl = document.getElementById('chat');
const chatLogEl = document.getElementById('chat-log');
const chatInputEl = document.getElementById('chat-input');
const CHAT_CLIENT_MAX = 300;
const CHAT_CLIENT_HISTORY = 100;

function updateChatVisibility() {
  const visible = started || chatOpen || chatMessages.length > 0;
  chatEl.classList.toggle('visible', visible);
  if (visible) chatEl.setAttribute('aria-hidden', 'false');
  else chatEl.setAttribute('aria-hidden', 'true');
}

function addChatMessage(raw) {
  if (!raw || typeof raw.text !== 'string') return null;
  const text = raw.text.trim().slice(0, CHAT_CLIENT_MAX);
  if (!text) return null;
  const id = raw.id !== undefined && raw.id !== null ? raw.id : 'local-' + (++chatLocalSeq);
  if (chatMessages.some((m) => m.id === id)) return null;
  const rec = {
    id, from: typeof raw.from === 'string' ? raw.from : (MP && MP.id) || 'local',
    name: typeof raw.name === 'string' && raw.name ? raw.name : 'Wanderer',
    color: typeof raw.color === 'string' ? raw.color : '#9dd8ff',
    text, at: Number(raw.at) || Date.now(), system: raw.system === true,
  };
  chatMessages.push(rec);
  while (chatMessages.length > CHAT_CLIENT_HISTORY) chatMessages.shift();
  const line = document.createElement('div');
  line.className = 'chat-line' + (MP && rec.from === MP.id ? ' own' : '') + (rec.system ? ' system' : '');
  const name = document.createElement('span');
  name.className = 'chat-name';
  name.textContent = rec.name;
  name.style.color = /^#[0-9a-fA-F]{3,8}$/.test(rec.color) ? rec.color : '#9dd8ff';
  const body = document.createElement('span');
  body.className = 'chat-text';
  body.textContent = rec.text;
  line.appendChild(name); line.appendChild(body);
  chatLogEl.appendChild(line);
  while (chatLogEl.children.length > CHAT_CLIENT_HISTORY) chatLogEl.removeChild(chatLogEl.firstChild);
  chatLogEl.scrollTop = chatLogEl.scrollHeight;
  updateChatVisibility();
  return rec;
}

function resetChatHistory(history) {
  chatMessages.length = 0;
  chatLogEl.replaceChildren();
  for (const m of Array.isArray(history) ? history.slice(-CHAT_CLIENT_HISTORY) : []) addChatMessage(m);
  updateChatVisibility();
}

function openChat() {
  if (playerDead || chatOpen || optionsOpen || invOpen || craftOpen || furnaceOpen || furnaceRadialOpen || backpackOpen || chestOpen || BUILD.radialOpen || codePadOpen || codeLockRadialOpen || !hasPointerControl()) return false;
  chatOpen = true;
  for (const k in keys) keys[k] = false; // no movement key stays latched while typing
  setSoftLock(false);
  chatInputEl.value = '';
  chatEl.classList.add('open');
  if (typeof updateGiveAutocomplete === 'function') updateGiveAutocomplete();
  updateChatVisibility();
  if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  locked = false;
  syncOverlay();
  try { chatInputEl.focus({ preventScroll: true }); } catch (e) { try { chatInputEl.focus(); } catch (e2) { /* ignore */ } }
  return true;
}

function closeChat(relock = true) {
  if (!chatOpen) return;
  chatOpen = false;
  chatEl.classList.remove('open');
  try { chatInputEl.blur(); } catch (e) { /* ignore */ }
  chatInputEl.value = '';
  if (typeof updateGiveAutocomplete === 'function') updateGiveAutocomplete();
  if (relock) requestLock();
  syncOverlay();
  updateChatVisibility();
}

function sendChatMessage() {
  if (!chatOpen) return false;
  const text = chatInputEl.value.trim();
  if (!text) return false; // keep the composer open until there is something to send
  let sent = false;
  if (MP && MP.online) sent = MP.sendChat(text);
  if (!sent) {
    // Offline solo fallback: the local chat still works even without a room.
    addChatMessage({ from: (MP && MP.id) || 'local', name: (MP && MP.name) || 'You',
      color: (MP && MP.color) || '#ffd27f', text, at: Date.now() });
  }
  closeChat(true); // sending always hands the hidden cursor straight back to camera control
  return true;
}

function syncOverlay() {
  // The start title/prompt exists only until the first successful lock. After
  // that Escape/options (or any other pointer-lock release) only ever shows the
  // relevant game UI: there is no controls/pause screen to pop back up.
  overlay.style.display = (!started && !playerDead && !invOpen && !craftOpen && !BUILD.radialOpen && !optionsOpen && !furnaceOpen && !furnaceRadialOpen && !backpackOpen && !chestOpen && !chatOpen && !codePadOpen && !codeLockRadialOpen) ? 'flex' : 'none';
  const reticle = (locked || softLocked) && !playerDead && !optionsOpen && !invOpen && !craftOpen && !furnaceOpen && !furnaceRadialOpen && !backpackOpen && !chestOpen && !chatOpen && !codePadOpen && !codeLockRadialOpen;
  const heldGun = vmId === 'rifle' || vmId === 'uzi';
  crosshair.style.display = reticle && !heldGun ? 'block' : 'none';
  const gunCross = document.getElementById('gun-crosshair');
  if (gunCross) gunCross.style.display = reticle && heldGun ? 'block' : 'none';
}

function requestLock() {
  if (playerDead) return;
  // Hide the cursor and keep camera look alive straight away; a successful
  // pointerlockchange clears the grace state in favour of the native lock.
  setSoftLock(true);
  try {
    const p = renderer.domElement.requestPointerLock();
    if (p && p.catch) p.catch(() => {});
  } catch (e) { /* older browsers: ignore */ }
}

// ---- Vitals HUD + damage / death / respawn ------------------------------
// The DOM bars are the single visual source for health, water and hunger.
// renderVitals() is cheap and only runs on an actual vital change (or once at
// startup), so there is no per-frame layout work for the HUD.
const vitalEls = {};
for (const key of ['health', 'water', 'hunger']) {
  const root = document.getElementById('vital-' + key);
  vitalEls[key] = root ? { root, fill: root.querySelector('.vital-fill') } : null;
}
const deathEl = document.getElementById('death-screen');
const deathMessageEl = document.getElementById('death-message');
const respawnBtn = document.getElementById('respawn-btn');

function renderVitals(flashDamage = false) {
  const rows = [
    ['health', health, MAX_HEALTH], ['water', waterLevel, MAX_WATER], ['hunger', hunger, MAX_HUNGER],
  ];
  for (const [key, value, max] of rows) {
    const ui = vitalEls[key];
    if (!ui) continue;
    const clamped = Math.max(0, Math.min(max, value));
    const shown = Math.round(clamped * 10) / 10;
    ui.fill.style.width = (clamped / max * 100).toFixed(3) + '%';
    ui.root.dataset.value = String(shown);
    ui.root.setAttribute('aria-valuenow', String(shown));
    ui.root.setAttribute('aria-valuetext', Math.round(clamped) + ' out of ' + max);
    if (key === 'health') ui.root.classList.toggle('critical', !playerDead && health > 0 && health <= 25);
  }
  if (flashDamage && vitalEls.health) {
    const root = vitalEls.health.root;
    root.classList.remove('hit');
    void root.offsetWidth; // restart the flash even on a rapid second hit
    root.classList.add('hit');
  }
}

function vitalsSnapshot() {
  return {
    health, hunger, water: waterLevel, alive: !playerDead, dead: playerDead,
    maxHealth: MAX_HEALTH, maxHunger: MAX_HUNGER, maxWater: MAX_WATER,
    healthPercent: health / MAX_HEALTH * 100, hungerPercent: hunger / MAX_HUNGER * 100,
    waterPercent: waterLevel / MAX_WATER * 100,
    lastDamage: lastDamage ? { ...lastDamage } : null, deathCause: deathCause || null,
  };
}

function deathMessageFor(cause) {
  switch (String(cause || '').toLowerCase()) {
    case 'fall': case 'fall_damage': return 'The fall was too much.';
    case 'arrow': return 'An arrow found its mark.';
    case 'rifle': case 'uzi': case 'gunshot': return 'A shot found its mark.';
    case 'headshot': return 'A shot found its mark.';
    case 'code_lock': case 'code lock': return 'The lock bit back.';
    default: return 'The island claimed you.';
  }
}

// The one damage entry point gameplay systems use. It ignores non-positive or
// non-finite amounts and anything arriving after death, clamps health at zero,
// flashes/updates the HUD, and streams the new vitals to the shared room. It
// returns the amount actually applied so damage callers can log/reproduce it.
function damagePlayer(amount, cause = 'damage') {
  const n = Number(amount);
  if (playerDead) return { ok: false, applied: 0, health, dead: true, reason: 'dead' };
  if (!Number.isFinite(n) || n <= 0) return { ok: false, applied: 0, health, dead: false, reason: 'invalid' };
  const applied = Math.min(health, n);
  health = Math.max(0, health - applied);
  const label = typeof cause === 'string' && cause.trim() ? cause.trim().slice(0, 64) : 'damage';
  lastDamage = { amount: applied, cause: label, at: Date.now() };
  renderVitals(true);
  if (health <= 0) enterDeath(label);
  else if (MP && !applyingRemote) MP.syncNow();
  return { ok: true, applied, health, dead: playerDead };
}

// Enter the death state: freeze/fade into the death screen, drop any open
// gameplay dialog or build preview without trying to re-lock the pointer, and
// tell the room. The client-owned health is zero from here until respawn.
function enterDeath(cause) {
  if (playerDead) return;
  playerDead = true;
  health = 0;
  deathCause = typeof cause === 'string' && cause.trim() ? cause.trim().slice(0, 64) : 'damage';
  for (const k in keys) keys[k] = false;
  altHeld = false; altSnapT = 0; playerSprinting = false;
  ladderLaunch = false; ladderJumpLatch = false; ladderJumpTicks = 0;
  primaryHeld = false;
  cancelGunActions();
  if (typeof cancelBandage === 'function') cancelBandage('dead');
  if (typeof cancelBerryEating === 'function') cancelBerryEating('dead');
  if (BOW.drawing || BOW.rmbHeld) releaseBowDraw();
  furnaceHold = null;
  codeLockHold = null;
  if (drag) { endDragVisuals(); drag = null; }
  if (BUILD.radialOpen) closeRadial(false, false);
  if (BUILD.mode === 'build') exitBuildMode();
  if (furnaceRadialOpen) closeFurnaceRadial(false);
  if (codeLockRadialOpen) closeCodeLockRadial(false);
  if (codePadOpen) closeCodePad(false);
  if (furnaceOpen) closeFurnace(false);
  if (backpackOpen) closeBackpack(false);
  if (chestOpen) closeChest(false);
  if (invOpen) toggleInventory(false, false);
  if (craftOpen) closeCrafting(false);
  if (chatOpen) closeChat(false);
  if (optionsOpen) closeOptions(false);
  setSoftLock(false);
  if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  locked = false;
  if (deathMessageEl) deathMessageEl.textContent = deathMessageFor(deathCause);
  document.body.classList.add('player-dead');
  if (deathEl) { deathEl.classList.add('open'); deathEl.setAttribute('aria-hidden', 'false'); }
  renderVitals();
  syncOverlay();
  try { if (respawnBtn) respawnBtn.focus({ preventScroll: true }); } catch (e) { /* older browsers */ }
  // Leave the fallen body as individual physical limbs and turn every item
  // stack in the inventory (including the hotbar) into a lootable backpack.
  spawnOwnCorpse();
  const carried = inv.map((s) => s ? { id: s.id, count: s.count } : null);
  if (MP && !applyingRemote) {
    MP.syncNow(); // server must see health 0 before accepting the death record
    if (MP.online) {
      MP.publishDeath(carried);
    } else if (carried.some(Boolean)) {
      const now = Date.now();
      upsertBackpack({ uid: 'local:bp' + now, owner: 'local', ownerName: MP.name || 'Wanderer',
        x: pos.x, y: pos.y, z: pos.z, yaw, items: carried, createdAt: now, expiresAt: now + BACKPACK_LIFETIME_MS });
    }
  }
}

// Respawn is a fresh start at the island spawn: full health/hunger/water,
// zeroed velocity and the original facing direction. The death screen's button
// click is a user gesture, so requestLock() can immediately hide the cursor
// and return straight to camera control.
function respawnPlayer() {
  if (!playerDead) return false;
  playerDead = false;
  health = MAX_HEALTH; hunger = MAX_HUNGER; waterLevel = MAX_WATER;
  lastDamage = null; deathCause = '';
  document.body.classList.remove('player-dead');
  if (deathEl) { deathEl.classList.remove('open'); deathEl.setAttribute('aria-hidden', 'true'); }
  try { if (respawnBtn) respawnBtn.blur(); } catch (e) { /* ignore */ }
  if (vitalEls.health) vitalEls.health.root.classList.remove('hit');
  for (const k in keys) keys[k] = false;
  altHeld = false; altSnapT = 0; playerSprinting = false;
  ladderLaunch = false; ladderJumpLatch = false; ladderJumpTicks = 0; primaryHeld = false; furnaceHold = null; codeLockHold = null;
  const [sx, , sz] = SPAWN;
  pos.set(sx, sampleTerrain(sx, sz), sz); vel.set(0, 0, 0);
  onGround = true; landPause = 0;
  yaw = Math.atan2(sx - cabin.x, sz - cabin.z); headYaw = yaw; pitch = 0;
  // A respawn is a fresh character, not the old backpack: replace EVERY
  // inventory slot (upper grid + hotbar) with fresh copies of the spawn
  // defaults, discard any drawn/chambered bow state and put the axe back in
  // hand. The death backpack stays in the world for other players to loot.
  const freshInventory = makeDefaultInventory();
  for (let i = 0; i < inv.length; i++) inv[i] = freshInventory[i];
  BOW.chambered = 0; BOW.drawing = false; BOW.ready = false; BOW.rmbHeld = false; BOW.drawT = 0; BOW.returnT = 0;
  resetGunState();
  if (vmBowArrow) vmBowArrow.visible = false;
  selected = 0;
  if (typeof resetOperatorEquipment === 'function') resetOperatorEquipment(true);
  else if (typeof resetOperatorEquipment !== 'undefined') resetOperatorEquipment(true);
  renderSlots();
  selectHotbar(0);
  renderVitals();
  if (MP && !applyingRemote) {
    // Health on the server only moves down from owner reports (or up through
    // this explicit respawn op), so a death screen click cannot be raced by a
    // stale ready-to-respawn state packet.
    MP.notifyRespawn();
    MP.syncNow();
  }
  if (started) requestLock();
  syncOverlay();
  return true;
}

if (respawnBtn) respawnBtn.addEventListener('click', (e) => {
  e.preventDefault();
  e.stopPropagation();
  respawnPlayer();
});
renderVitals();

// Browsers reject pointer-lock requests made from an Escape keydown, which is
// why closing the options menu with Escape used to leave a free cursor. The
// soft lock above keeps looking/moving immediately; these trusted events try
// to upgrade to real pointer lock as soon as the browser permits it. Escape
// itself is excluded on keydown (it belongs to the dialog toggle), but its
// keyup is a harmless extra chance to acquire the lock.
window.addEventListener('keydown', (e) => {
  if (!softLocked || locked || e.code === 'Escape') return;
  if (optionsOpen || invOpen || craftOpen || furnaceOpen || furnaceRadialOpen || backpackOpen || chestOpen || BUILD.radialOpen || codePadOpen || codeLockRadialOpen) return;
  requestLock();
}, true);
window.addEventListener('keyup', (e) => {
  if (e.code !== 'Escape' || !softLocked || locked) return;
  if (optionsOpen || invOpen || craftOpen || furnaceOpen || furnaceRadialOpen || backpackOpen || chestOpen || BUILD.radialOpen || codePadOpen || codeLockRadialOpen) return;
  requestLock();
}, true);
window.addEventListener('pointerdown', (e) => {
  if (!softLocked || locked) return;
  if (optionsOpen || invOpen || craftOpen || furnaceOpen || furnaceRadialOpen || backpackOpen || chestOpen || BUILD.radialOpen || codePadOpen || codeLockRadialOpen) return;
  requestLock();
}, true);

// ---- Escape options menu ------------------------------------------------
// FOV is live: every slider input updates the camera projection immediately.
// The range/limit lives in the HTML (min70 max90) and is clamped here too.
function applyFov(value) {
  const fov = THREE.MathUtils.clamp(Number(value), 70, 90);
  if (!Number.isFinite(fov)) return;
  camera.fov = fov;
  camera.updateProjectionMatrix();
  if (fovSliderEl) fovSliderEl.value = String(fov);
  if (fovValueEl) fovValueEl.textContent = Math.round(fov) + '°';
}

function openOptions() {
  if (playerDead || optionsOpen || invOpen || craftOpen || furnaceOpen || chestOpen || backpackOpen || BUILD.mode === 'build' || chatOpen || codePadOpen || codeLockRadialOpen) return;
  setSoftLock(false);
  optionsOpen = true;
  optionsEl.classList.add('open');
  // Releasing lock hands control to the real cursor so the slider can be
  // dragged. Do not leave a movement key latched while the dialog is up.
  for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space']) keys[k] = false;
  applyFov(camera.fov);
  if (document.pointerLockElement && document.exitPointerLock) document.exitPointerLock();
  locked = false;
  syncOverlay();
  try { fovSliderEl.focus({ preventScroll: true }); } catch (e) { /* older browsers */ }
}

function closeOptions(relock = true) {
  if (!optionsOpen) return;
  optionsOpen = false;
  optionsEl.classList.remove('open');
  try { fovSliderEl.blur(); } catch (e) { /* ignore */ }
  if (relock && !invOpen && !craftOpen && !backpackOpen && !furnaceOpen && !chestOpen && !BUILD.radialOpen && !codePadOpen && !codeLockRadialOpen) requestLock();
  syncOverlay();
}

fovSliderEl.addEventListener('input', () => applyFov(fovSliderEl.value));
fovSliderEl.addEventListener('change', () => applyFov(fovSliderEl.value));
applyFov(camera.fov);

// Mouse Sensitivity is also live. The slider stores a multiplier (0.2–3.0,
// 0.05 steps, default 1.0); the readout is that multiplier as a percentage.
// All camera-look deltas (normal look, pitch and Alt free-look) use it, while
// UI pointers/drags and the radial selector keep pixel-for-pixel motion.
function applyMouseSensitivity(value) {
  const sensitivity = THREE.MathUtils.clamp(Number(value), MOUSE_SENSITIVITY.min, MOUSE_SENSITIVITY.max);
  if (!Number.isFinite(sensitivity)) return;
  mouseSensitivity = Math.round(sensitivity * 100) / 100;
  if (mouseSensitivitySliderEl) mouseSensitivitySliderEl.value = String(mouseSensitivity);
  if (mouseSensitivityValueEl) mouseSensitivityValueEl.textContent = Math.round(mouseSensitivity * 100) + '%';
}
if (mouseSensitivitySliderEl) {
  mouseSensitivitySliderEl.addEventListener('input', () => applyMouseSensitivity(mouseSensitivitySliderEl.value));
  mouseSensitivitySliderEl.addEventListener('change', () => applyMouseSensitivity(mouseSensitivitySliderEl.value));
}
applyMouseSensitivity(mouseSensitivity);

function toggleInventory(open, relock = true) {
  const want = open !== undefined ? open : !invOpen;
  if (want === invOpen) return;
  invOpen = want;
  upperEl.classList.toggle('open', invOpen);
  titleEl.classList.toggle('open', invOpen);
  document.body.classList.toggle('operator-equip-open', invOpen);
  if (invOpen) {
    setSoftLock(false);
    if (document.exitPointerLock) document.exitPointerLock();
  } else {
    if (relock) requestLock();
    target = null;
    pickupEl.style.display = 'none';
  }
  syncOverlay();
}

document.addEventListener('keydown', (e) => {
  if (playerDead) return; // death screen owns input; its focused RESPAWN button handles Enter/Space
  if (codePadOpen) { handleCodePadKeyDown(e); return; }
  if (optionsOpen) {
    if (e.code === 'Escape') { e.preventDefault(); closeOptions(); }
    else if (e.code === 'Tab' || e.code === 'Space') e.preventDefault();
    return; // dialog owns keyboard input; gameplay hotkeys are inactive
  }
  if (chatOpen) {
    // The focused #chat-input receives ordinary typed characters. Only the
    // chat controls are handled here; the game hotbar/movement stay inert.
    if (e.isComposing || e.keyCode === 229) return; // IME composition owns Enter
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      e.preventDefault();
      if (!e.repeat) sendChatMessage();
    } else if (e.code === 'Tab' || e.code === 'Escape') {
      e.preventDefault();
      if (!e.repeat) closeChat();
    }
    return;
  }
  if (craftOpen) {
    // Q or Tab swaps straight to the inventory without relocking. Escape
    // closes crafting and brings up OPTIONS (leaving OPTIONS always returns
    // to plain aiming, never back into a menu). Other gameplay keys were
    // already recorded by stage06, so WASD/Shift/Space keep working.
    if (e.code === 'Escape' && !e.repeat) { e.preventDefault(); closeCrafting(false); openOptions(); return; }
    if ((e.code === 'Tab' || e.code === 'KeyQ') && !e.repeat) { e.preventDefault(); swapCraftingToInventory(); return; }
    if (e.code === 'Tab' || e.code === 'KeyQ' || e.code === 'Space') e.preventDefault();
    return;
  }
  if (furnaceOpen) {
    // Tab is the furnace workbench's close/cancel key and must win over the
    // normal hotbar inventory toggle below. E/Esc remain accepted recovery
    // keys for existing habits. closeFurnace() requests pointer lock again,
    // so closing with Tab returns straight to hidden-cursor camera control
    // instead of leaving a free cursor that needs a click to recapture.
    if (e.code === 'Escape' && !e.repeat) { closeFurnace(false); openOptions(); e.preventDefault(); return; }
    if ((e.code === 'Tab' || e.code === 'KeyE') && !e.repeat) closeFurnace();
    e.preventDefault();
    return;
  }
  if (backpackOpen) {
    // A looted backpack uses the same close conventions as the workbench:
    // Tab/E/Escape discard any drag and return straight to camera control.
    if (e.code === 'Escape' && !e.repeat) { closeBackpack(false); openOptions(); e.preventDefault(); return; }
    if ((e.code === 'Tab' || e.code === 'KeyE') && !e.repeat) closeBackpack();
    e.preventDefault();
    return;
  }
  if (chestOpen) {
    // The chest grid is a non-modal left sidebar beside the same fixed
    // inventory. Tab/E close it back to camera control; Escape closes it and
    // brings up OPTIONS (leaving OPTIONS returns to normal aiming).
    if (e.code === 'Escape' && !e.repeat) { closeChest(false); openOptions(); e.preventDefault(); return; }
    if ((e.code === 'Tab' || e.code === 'KeyE') && !e.repeat) closeChest();
    e.preventDefault();
    return;
  }
  if (furnaceRadialOpen) {
    if (e.code === 'Escape') { closeFurnaceRadial(false); furnaceHold = null; openOptions(); e.preventDefault(); return; }
    e.preventDefault(); return;
  }
  if (codeLockRadialOpen) {
    if (e.code === 'Escape') { closeCodeLockRadial(false); codeLockHold = null; openOptions(); e.preventDefault(); return; }
    e.preventDefault(); return;
  }
  if (e.code === 'Tab') {
    e.preventDefault();
    if (!e.repeat && (locked || softLocked || invOpen)) toggleInventory();
    return;
  }
  if (e.code === 'KeyQ' && !e.repeat) {
    if (BUILD.mode === 'build') return;
    e.preventDefault();
    if (invOpen) swapInventoryToCrafting();
    else if (locked || softLocked) openCrafting();
    return;
  }
  if (e.code === 'KeyT' && !e.repeat) {
    if (!invOpen && hasPointerControl()) { e.preventDefault(); openChat(); }
    return;
  }
  if (e.code === 'Escape') {
    if (invOpen) { e.preventDefault(); toggleInventory(false, false); openOptions(); return; }
    // In build mode the build-system handler below consumes Esc to leave the
    // build first; otherwise Esc is the options-menu toggle.
    if (BUILD.mode !== 'build') { e.preventDefault(); openOptions(); }
    return;
  }
  if (e.code === 'KeyE') {
    // Existing dropped-item pickup keeps priority; otherwise E operates a
    // door/lock the player is looking at, or begins the tap/hold gesture on a
    // clay furnace or a mounted code lock (tap acts, hold opens its radial).
      if (!invOpen && (locked || softLocked)) {
        if (tryPickup()) return;
        if (tryPickupHemp()) return;
        if (!e.repeat && typeof tryPickupBerry === 'function' && tryPickupBerry()) return;
        if (e.repeat) return;
      const lockHit = codeLockUnderCrosshair();
      if (lockHit && !codeLockHold) {
        codeLockHold = { door: lockHit.door, t: 0, active: false, down: true };
        return;
      }
      if (!tryToggleDoor()) {
        const backpack = !e.repeat ? backpackUnderCrosshair() : null;
        if (backpack) { openBackpack(backpack); return; }
        if (!e.repeat) {
          const chest = chestUnderCrosshair();
          if (chest) { openChest(chest); return; }
        }
        const furn = !e.repeat ? furnaceUnderCrosshair() : null;
        if (furn && !furnaceHold) furnaceHold = { rec: furn, t: 0, active: false, down: true };
      }
    }
    return;
  }
  const m = /^Digit([1-6])$/.exec(e.code);
  if (m) selectHotbar(Number(m[1]) - 1);
});

renderer.domElement.addEventListener('mousedown', (e) => {
  if (playerDead || craftOpen || furnaceOpen || furnaceRadialOpen || backpackOpen || chestOpen || chatOpen || codePadOpen || codeLockRadialOpen) return; // death/dialogs own the pointer
  // Clicking the world with the inventory open closes it.
  if (invOpen && e.button === 0) { toggleInventory(false); return; }
  // After the one-time start title is gone, losing the pointer lock (for
  // example after alt-tabbing) must not strand the player without input.
  // A normal click on the game view simply recaptures the mouse; it does not
  // swing/place/fire on that click. The radial menu is its own unlocked mode.
  if (!locked && !BUILD.radialOpen) {
    if (e.button === 0) requestLock();
    return;
  }
  // In build mode the build handler owns the left button (place a piece).
  if (BUILD.mode === 'build') return;
  if (e.button === 0) {
    if (vmId === 'bow') tryFireBow(); // only fires when RMB holds a fully drawn bow
    else if (vmId === 'rifle' || vmId === 'uzi') startGunTrigger();
    else if (vmId === 'bandage') tryApplyBandage();
    else if (vmId === 'berries') tryEatBerries();
    // Held C4: left click throws one live charge at the view direction. The
    // charge activates on contact/landing (see stage 17c), not on drag-drop.
    else if (vmId === 'c4') throwC4FromHand();
    else if (ITEMS[vmId] && ITEMS[vmId].category === 'deployable') tryPlaceDeployable();
    else if (SWING_CFG[vmId]) {
      primaryHeld = true; // holding LMB keeps swinging axe/pickaxe at its cadence
      startSwing();
    }
  } else if (e.button === 2) {
    startBowDraw();
  }
});
