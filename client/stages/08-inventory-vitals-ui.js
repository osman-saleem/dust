'use strict';
// Dust client stage: Default inventory/factory, slots/chat/vitals HUD, damage-death-respawn flow and Escape options dialog.
// Loaded in manifest order by client/boot.js as a classic script so stages share
// the same global lexical environment. See client/README.md before editing.
// ---- Inventory state ----
const INV_COLS = 6;
const INV_ROWS = 5;
const HOTBAR_ROW = 4;
const HOTBAR_START = INV_COLS * HOTBAR_ROW; // 24
// One authoritative definition for a fresh join AND a death respawn: the
// shared starter kit is exactly one Rock + one Torch in hotbar slots 0 and 1
// (inventory indices 24/25), with slot 0 (Rock) selected. shared/game-rules.js
// owns the kit so the client default, server fresh profile, death respawn, the
// one-time legacy reset and tests cannot drift. Always returns new stack
// objects so later pickups/loot never mutate defaults.
function makeDefaultInventory() {
  return globalThis.DustRules.starterInventory();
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
      if (e.button !== 0 && e.button !== 1) return;
      e.preventDefault();
      // Drag, middle-click half-split and shift-click auto-transfer all share
      // the stage 09 handler (ghost-at-click, merge rules and container
      // transfers live beside the rest of the drag/drop code).
      handleInventorySlotMouseDown(i, e);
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
// Outgoing player chat stays capped at 300, but read-only system replies such
// as /buildstatus carry live ledgers/crew state and must reach the observer
// intact instead of being cut at the send limit.
const CHAT_DISPLAY_MAX = 1600;
const CHAT_CLIENT_HISTORY = 100;
// A new message only pulls the log down when the reader is already at (or
// within a few pixels of) the bottom. Scrolled-up history stays put while new
// messages arrive; reopening chat returns to the newest line.
const CHAT_SCROLL_BOTTOM_EPSILON = 12;
const CHAT_SCROLL_PAGE_MIN = 40;

function chatLogAtBottom() {
  if (!chatLogEl) return true;
  return chatLogEl.scrollHeight - chatLogEl.scrollTop - chatLogEl.clientHeight <= CHAT_SCROLL_BOTTOM_EPSILON;
}

function updateChatVisibility() {
  const visible = started || chatOpen || chatMessages.length > 0;
  chatEl.classList.toggle('visible', visible);
  if (visible) chatEl.setAttribute('aria-hidden', 'false');
  else chatEl.setAttribute('aria-hidden', 'true');
}

function addChatMessage(raw) {
  if (!raw || typeof raw.text !== 'string') return null;
  const text = raw.text.trim().slice(0, CHAT_DISPLAY_MAX);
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
  // Decide "follow the newest line" from the position BEFORE this message is
  // appended; a reader scrolled up keeps their place when new lines arrive.
  const followBottom = chatLogAtBottom();
  const prevScrollTop = chatLogEl.scrollTop;
  chatLogEl.appendChild(line);
  while (chatLogEl.children.length > CHAT_CLIENT_HISTORY) chatLogEl.removeChild(chatLogEl.firstChild);
  if (followBottom) chatLogEl.scrollTop = chatLogEl.scrollHeight;
  else chatLogEl.scrollTop = prevScrollTop;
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
  if (playerDead || chatOpen || optionsOpen || invOpen || craftOpen || furnaceOpen || furnaceRadialOpen || backpackOpen || chestOpen || BUILD.radialOpen || codePadOpen || codeLockRadialOpen || deployOverlayOpen() || !hasPointerControl()) return false;
  chatOpen = true;
  for (const k in keys) keys[k] = false; // no movement key stays latched while typing
  setSoftLock(false);
  chatInputEl.value = '';
  chatEl.classList.add('open');
  if (typeof updateGiveAutocomplete === 'function') updateGiveAutocomplete();
  updateChatVisibility();
  // Opening chat always starts at the newest message; scrolling up from here
  // is preserved while the chat stays open.
  chatLogEl.scrollTop = chatLogEl.scrollHeight;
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

// Wheel containment while chat is open: wheeling over the log scrolls it
// directly (line/page delta modes converted to pixels) and the event is
// consumed at the chat box, so camera/build wheel handlers behind it never
// fire. Wheeling over the composer or empty chat padding is swallowed too.
if (chatEl) {
  chatEl.addEventListener('wheel', (e) => {
    if (!chatOpen) return;
    e.stopPropagation();
    if (e.cancelable) e.preventDefault();
    const overLog = !!(e.target && e.target.closest && e.target.closest('#chat-log'));
    if (!overLog || !chatLogEl) return;
    let delta = Number(e.deltaY) || 0;
    if (e.deltaMode === 1) delta *= 16; // DOM_DELTA_LINE
    else if (e.deltaMode === 2) delta *= Math.max(1, chatLogEl.clientHeight); // DOM_DELTA_PAGE
    if (delta) chatLogEl.scrollTop += delta;
  }, { passive: false });
}

function syncOverlay() {
  // The start title/prompt exists only until the first successful lock. After
  // that Escape/options (or any other pointer-lock release) only ever shows the
  // relevant game UI: there is no controls/pause screen to pop back up.
  overlay.style.display = (!started && !playerDead && !invOpen && !craftOpen && !BUILD.radialOpen && !optionsOpen && !furnaceOpen && !furnaceRadialOpen && !backpackOpen && !chestOpen && !chatOpen && !codePadOpen && !codeLockRadialOpen && !deployOverlayOpen()) ? 'flex' : 'none';
  const reticle = (locked || softLocked) && !playerDead && !optionsOpen && !invOpen && !craftOpen && !furnaceOpen && !furnaceRadialOpen && !backpackOpen && !chestOpen && !chatOpen && !codePadOpen && !codeLockRadialOpen && !deployOverlayOpen();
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
const deathBagsEl = document.getElementById('death-bags');
const deathNoticeEl = document.getElementById('death-notice');
// Sleeping-bag death list: a projection of the server's authoritative owned
// bags + cooldown timestamps. `deathBagsOffset` maps Date.now() onto the room
// clock so the live countdown matches the server's availability decision.
let deathBags = [];
let deathBagsOffset = 0;
let deathBagsTimer = 0;
let deathBagsSig = '';
function setDeathNotice(text) { if (deathNoticeEl) deathNoticeEl.textContent = text || ''; }
function bagRemainingMs(bag) { return Math.max(0, (Number(bag.cooldownUntil) || 0) - (Date.now() + deathBagsOffset)); }
function formatBagRemaining(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
function deathBagsFromWorld() {
  const out = [];
  if (typeof DEPLOY === 'undefined' || !DEPLOY || !Array.isArray(DEPLOY.placed)) return out;
  const me = (typeof MP !== 'undefined' && MP && MP.id) || 'local';
  for (const rec of DEPLOY.placed) {
    if (!rec || rec.type !== 'sleeping_bag') continue;
    const owner = rec.netOwner || rec.owner || 'local';
    if (owner !== me) continue;
    const data = rec.data || {};
    out.push({
      uid: rec.netUid || rec.uid || ('local:e' + rec.id),
      name: rec.name || data.name || globalThis.DustRules.SLEEPING_BAG_DEFAULT_NAME,
      cooldownUntil: Number(rec.cooldownUntil != null ? rec.cooldownUntil : data.cooldownUntil) || 0,
      x: Number(rec.x != null ? rec.x : data.x) || 0,
      z: Number(rec.z != null ? rec.z : data.z) || 0,
      base: Number(rec.base != null ? rec.base : data.base) || 0,
    });
  }
  out.sort((a, b) => String(a.uid).localeCompare(String(b.uid)));
  return out;
}
function setDeathBags(msg) {
  if (!msg || !Array.isArray(msg.bags)) return;
  deathBags = msg.bags.map((b) => ({
    uid: String(b.uid || ''), name: String(b.name || globalThis.DustRules.SLEEPING_BAG_DEFAULT_NAME),
    cooldownUntil: Number(b.cooldownUntil) || 0,
    x: Number(b.x) || 0, z: Number(b.z) || 0, base: Number(b.base) || 0,
  })).filter((b) => b.uid);
  deathBagsOffset = Number.isFinite(Number(msg.now)) ? Number(msg.now) - Date.now() : 0;
  if (playerDead) renderDeathBags(true);
}
function applyDeathBagUpdate(msg) {
  if (!msg || !msg.uid) return;
  const me = (typeof MP !== 'undefined' && MP && MP.id) || 'local';
  const i = deathBags.findIndex((b) => b.uid === msg.uid);
  if (msg.owner === me) {
    const prev = i >= 0 ? deathBags[i] : {};
    const entry = {
      uid: msg.uid, name: msg.name || prev.name || 'Sleeping Bag',
      cooldownUntil: Number(msg.cooldownUntil) || 0,
      x: Number(msg.x != null ? msg.x : prev.x) || 0, z: Number(msg.z != null ? msg.z : prev.z) || 0,
      base: Number(msg.base != null ? msg.base : prev.base) || 0,
    };
    if (i >= 0) deathBags[i] = entry; else deathBags.push(entry);
  } else if (i >= 0) deathBags.splice(i, 1);
  if (playerDead) renderDeathBags(true);
}
function renderDeathBags(force = false) {
  if (!deathBagsEl) return;
  const sig = deathBags.map((b) => b.uid + '\u0001' + b.name + '\u0001' + b.cooldownUntil).join('\u0002');
  if (!force && sig === deathBagsSig) { updateDeathBagStates(); return; }
  deathBagsSig = sig;
  deathBagsEl.replaceChildren();
  for (const bag of deathBags) {
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'death-bag'; btn.dataset.uid = bag.uid;
    btn.setAttribute('role', 'listitem');
    const nm = document.createElement('span'); nm.className = 'bag-name'; nm.textContent = bag.name || 'Sleeping Bag';
    const st = document.createElement('span'); st.className = 'bag-state'; st.textContent = '';
    btn.appendChild(nm); btn.appendChild(st);
    btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); respawnAtBag(bag.uid); });
    deathBagsEl.appendChild(btn);
  }
  updateDeathBagStates();
}
function updateDeathBagStates() {
  if (!deathBagsEl) return;
  const kids = deathBagsEl.children;
  for (let i = 0; i < kids.length; i++) {
    const btn = kids[i];
    const bag = deathBags.find((b) => b.uid === btn.dataset.uid);
    if (!bag) continue;
    const ms = bagRemainingMs(bag), avail = ms <= 0;
    btn.disabled = !avail;
    btn.classList.toggle('on-cooldown', !avail);
    btn.setAttribute('aria-disabled', avail ? 'false' : 'true');
    const st = btn.querySelector('.bag-state');
    if (st) st.textContent = avail ? 'Available' : 'Cooldown ' + formatBagRemaining(ms);
    btn.setAttribute('aria-label', (bag.name || 'Sleeping Bag') + (avail ? ', available' : ', on cooldown ' + formatBagRemaining(ms)));
  }
}
// Called from the main loop: only re-renders countdown text while the death
// screen is open; the authoritative expiry lives in the server timestamps.
function updateDeathBags(dt) {
  if (!playerDead) return;
  deathBagsTimer -= dt;
  if (deathBagsTimer > 0) return;
  deathBagsTimer = 0.2;
  updateDeathBagStates();
}
function respawnAtBag(uid) {
  if (!playerDead) return false;
  const bag = deathBags.find((b) => b.uid === uid);
  if (!bag) return false;
  if (bagRemainingMs(bag) > 0) { setDeathNotice('That sleeping bag is still on cooldown.'); return false; }
  setDeathNotice('');
  if (typeof MP !== 'undefined' && MP && MP.online && typeof MP.requestPlayerRespawn === 'function') return !!MP.requestPlayerRespawn('bag', uid);
  const rec = (typeof findDeployByNet === 'function') ? findDeployByNet(uid) : null;
  if (rec) return respawnPlayer({ x: rec.x, z: rec.z, y: rec.base, yaw: rec.yaw || 0 });
  return false;
}
function respawnRandomBeach() {
  if (!playerDead) return false;
  setDeathNotice('');
  if (typeof MP !== 'undefined' && MP && MP.online && typeof MP.requestPlayerRespawn === 'function') return !!MP.requestPlayerRespawn('random');
  return respawnPlayer();
}
function applyRespawnRejected(msg) {
  setDeathNotice((msg && msg.message) || 'Respawn was refused.');
}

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
    case 'starvation': return 'You starved.';
    case 'dehydration': return 'You died of thirst.';
    case 'exposure': return 'Hunger and thirst claimed you.';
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
// Optional third argument: { flash, sync }. Continuous zero-need drain passes
// { flash: false, sync: false } so it does not retrigger the hit flash or send
// a state packet every frame; the regular 20 Hz player:state stream still
// carries the falling health. Single events (falls, hits, zaps) keep the
// default flash + immediate sync.
function damagePlayer(amount, cause = 'damage', options = null) {
  const n = Number(amount);
  // /noclip is an invincible inspection mode: no damage source (hit, fall,
  // zap, zero-need exposure, client-side debug call) can hurt the player.
  if (typeof noclipEnabled !== 'undefined' && noclipEnabled) return { ok: false, applied: 0, health, dead: false, reason: 'noclip' };
  if (playerDead) return { ok: false, applied: 0, health, dead: true, reason: 'dead' };
  if (!Number.isFinite(n) || n <= 0) return { ok: false, applied: 0, health, dead: false, reason: 'invalid' };
  const flash = !(options && options.flash === false);
  const sync = !(options && options.sync === false);
  const applied = Math.min(health, n);
  health = Math.max(0, health - applied);
  const label = typeof cause === 'string' && cause.trim() ? cause.trim().slice(0, 64) : 'damage';
  lastDamage = { amount: applied, cause: label, at: Date.now() };
  renderVitals(flash);
  if (health <= 0) enterDeath(label);
  else if (sync && MP && !applyingRemote) MP.syncNow();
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
  if (typeof resetFallTracking === 'function') resetFallTracking();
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
  if (typeof cancelDeployOverlay === 'function') cancelDeployOverlay(false);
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
  // Project the player's owned sleeping bags immediately (local world records);
  // the room's authoritative bags:state with server cooldown timestamps then
  // replaces this projection as soon as it arrives.
  deathBags = deathBagsFromWorld(); deathBagsOffset = 0; deathBagsSig = ''; deathBagsTimer = 0;
  setDeathNotice(''); renderDeathBags(true);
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

// Local respawn reset: shared by the server-authoritative player:respawned
// handler, the offline solo fallback and the direct debug API. Takes an
// optional {x,y,z,yaw} spawn; defaults to the island SPAWN point.
function applyRespawnLocal(spawn) {
  playerDead = false;
  health = MAX_HEALTH; hunger = MAX_HUNGER; waterLevel = MAX_WATER;
  lastDamage = null; deathCause = '';
  // A fresh character starts grounded with no fall in progress and no lingering
  // zero-need exposure state; the next survival tick sees 100/100 and is safe.
  if (typeof resetFallTracking === 'function') resetFallTracking();
  if (typeof resetSurvivalTransient === 'function') resetSurvivalTransient();
  document.body.classList.remove('player-dead');
  if (deathEl) { deathEl.classList.remove('open'); deathEl.setAttribute('aria-hidden', 'true'); }
  try { if (respawnBtn) respawnBtn.blur(); } catch (e) { /* ignore */ }
  if (vitalEls.health) vitalEls.health.root.classList.remove('hit');
  for (const k in keys) keys[k] = false;
  altHeld = false; altSnapT = 0; playerSprinting = false;
  ladderLaunch = false; ladderJumpLatch = false; ladderJumpTicks = 0; primaryHeld = false; furnaceHold = null; codeLockHold = null;
  let sx, sy, sz, syaw;
  if (spawn && Number.isFinite(Number(spawn.x)) && Number.isFinite(Number(spawn.z))) {
    sx = Number(spawn.x); sz = Number(spawn.z);
    sy = Number.isFinite(Number(spawn.y)) ? Number(spawn.y) : sampleTerrain(sx, sz);
    syaw = Number.isFinite(Number(spawn.yaw)) ? Number(spawn.yaw) : Math.atan2(sx - cabin.x, sz - cabin.z);
  } else {
    [sx, , sz] = SPAWN;
    sy = sampleTerrain(sx, sz);
    syaw = Math.atan2(sx - cabin.x, sz - cabin.z);
  }
  pos.set(sx, sy, sz); vel.set(0, 0, 0);
  onGround = true; landPause = 0;
  yaw = syaw; headYaw = yaw; pitch = 0;
  // A respawn is a fresh character, not the old backpack: replace EVERY
  // inventory slot (upper grid + hotbar) with fresh copies of the shared
  // starter kit (one Rock + one Torch), discard any drawn/chambered bow state
  // and put the Rock (slot 0) back in hand. The death backpack stays in the
  // world for other players to loot.
  const freshInventory = makeDefaultInventory();
  for (let i = 0; i < inv.length; i++) inv[i] = freshInventory[i];
  BOW.chambered = 0; BOW.drawing = false; BOW.ready = false; BOW.rmbHeld = false; BOW.drawT = 0; BOW.returnT = 0;
  resetGunState();
  if (vmBowArrow) vmBowArrow.visible = false;
  selected = 0;
  if (typeof resetOperatorEquipment === 'function') resetOperatorEquipment(true);
  else if (typeof resetOperatorEquipment !== 'undefined') resetOperatorEquipment(true);
  deathBags = []; deathBagsSig = ''; setDeathNotice('');
  if (deathBagsEl) deathBagsEl.replaceChildren();
  renderSlots();
  selectHotbar(0);
  renderVitals();
  if (started) requestLock();
  syncOverlay();
  return true;
}

// Direct/offline respawn (kept synchronous for probes and the solo fallback):
// resets locally at SPAWN (or the given spawn) and tells the server as the
// legacy no-position reset. The normal death-screen buttons use the
// server-authoritative random-beach / sleeping-bag request paths instead.
function respawnPlayer(spawn) {
  if (!playerDead) return false;
  applyRespawnLocal(spawn);
  if (typeof MP !== 'undefined' && MP && !applyingRemote) {
    // Health on the server only moves down from owner reports (or up through
    // this explicit respawn op), so a death screen click cannot be raced by a
    // stale ready-to-respawn state packet.
    MP.notifyRespawn();
    MP.syncNow();
  }
  return true;
}

// Authoritative server respawn landing (player:respawned): adopt the server's
// safe position and reset locally. Ignored when a legacy direct respawn
// already reset us (avoids clobbering a fresh character after a late reply).
function applyServerRespawn(msg) {
  if (!playerDead) return false;
  const spawn = msg && Number.isFinite(Number(msg.x)) && Number.isFinite(Number(msg.z))
    ? { x: Number(msg.x), y: Number(msg.y), z: Number(msg.z), yaw: Number(msg.yaw) || 0 } : undefined;
  applyRespawnLocal(spawn);
  if (typeof MP !== 'undefined' && MP && MP.online) MP.syncNow();
  return true;
}

if (respawnBtn) respawnBtn.addEventListener('click', (e) => {
  e.preventDefault();
  e.stopPropagation();
  respawnRandomBeach();
});
renderVitals();

// Probe/debug facade for the sleeping-bag death list and respawn requests.
const deathUIAPI = {
  get bags() { return deathBags.map((b) => ({ ...b, remainingMs: bagRemainingMs(b), available: bagRemainingMs(b) <= 0 })); },
  get notice() { return deathNoticeEl ? deathNoticeEl.textContent : ''; },
  get offsetMs() { return deathBagsOffset; },
  setBags: setDeathBags, bagUpdate: applyDeathBagUpdate, render: renderDeathBags,
  respawnAtBag, respawnRandomBeach, update: updateDeathBags,
  get elements() {
    return deathBagsEl ? [...deathBagsEl.querySelectorAll('.death-bag')].map((b) => ({
      uid: b.dataset.uid, name: (b.querySelector('.bag-name') || {}).textContent || '',
      state: (b.querySelector('.bag-state') || {}).textContent || '', disabled: !!b.disabled,
    })) : [];
  },
};
const renameUIAPI = { apply: applyCharacterRename, sync: syncRenameField, onOwnNameChanged, reject: applyRenameRejected };

// Browsers reject pointer-lock requests made from an Escape keydown, which is
// why closing the options menu with Escape used to leave a free cursor. The
// soft lock above keeps looking/moving immediately; these trusted events try
// to upgrade to real pointer lock as soon as the browser permits it. Escape
// itself is excluded on keydown (it belongs to the dialog toggle), but its
// keyup is a harmless extra chance to acquire the lock.
window.addEventListener('keydown', (e) => {
  if (!softLocked || locked || e.code === 'Escape') return;
  if (optionsOpen || invOpen || craftOpen || furnaceOpen || furnaceRadialOpen || backpackOpen || chestOpen || BUILD.radialOpen || codePadOpen || codeLockRadialOpen || deployOverlayOpen()) return;
  requestLock();
}, true);
window.addEventListener('keyup', (e) => {
  if (e.code !== 'Escape' || !softLocked || locked) return;
  if (optionsOpen || invOpen || craftOpen || furnaceOpen || furnaceRadialOpen || backpackOpen || chestOpen || BUILD.radialOpen || codePadOpen || codeLockRadialOpen || deployOverlayOpen()) return;
  requestLock();
}, true);
window.addEventListener('pointerdown', (e) => {
  if (!softLocked || locked) return;
  if (optionsOpen || invOpen || craftOpen || furnaceOpen || furnaceRadialOpen || backpackOpen || chestOpen || BUILD.radialOpen || codePadOpen || codeLockRadialOpen || deployOverlayOpen()) return;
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
  if (playerDead || optionsOpen || invOpen || craftOpen || furnaceOpen || chestOpen || backpackOpen || BUILD.mode === 'build' || chatOpen || codePadOpen || codeLockRadialOpen || deployOverlayOpen()) return;
  setSoftLock(false);
  optionsOpen = true;
  optionsEl.classList.add('open');
  // Releasing lock hands control to the real cursor so the slider can be
  // dragged. Do not leave a movement key latched while the dialog is up.
  for (const k of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'Space']) keys[k] = false;
  applyFov(camera.fov);
  syncRenameField();
  setNameStatus('', false);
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
  if (relock && !invOpen && !craftOpen && !backpackOpen && !furnaceOpen && !chestOpen && !BUILD.radialOpen && !codePadOpen && !codeLockRadialOpen && !deployOverlayOpen()) requestLock();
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

// ---- Character rename (existing Escape/options panel) --------------------
// One text field + APPLY in the same options panel. The server owns validation
// and broadcasts player:renamed; only the display name changes, never the
// stable player id/token/operator/ownership records.
const characterNameInput = document.getElementById('character-name-input');
const characterNameApply = document.getElementById('character-name-apply');
const characterNameStatus = document.getElementById('character-name-status');
function setNameStatus(text, isError = false) {
  if (!characterNameStatus) return;
  characterNameStatus.textContent = text || '';
  characterNameStatus.classList.toggle('error', !!isError);
}
function syncRenameField() {
  if (characterNameInput) characterNameInput.value = (typeof MP !== 'undefined' && MP && MP.name) || '';
  if (characterNameApply) characterNameApply.disabled = !characterNameInput || !characterNameInput.value.trim();
}
function applyCharacterRename() {
  const raw = characterNameInput ? characterNameInput.value : '';
  const cleaned = String(raw || '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim();
  if (!cleaned) { setNameStatus('Name cannot be empty.', true); return false; }
  if (cleaned.length > 18) { setNameStatus('Name must be 18 characters or fewer.', true); return false; }
  if (typeof MP === 'undefined' || !MP || !MP.online || typeof MP.rename !== 'function') {
    setNameStatus('Connect to the server to rename your character.', true);
    return false;
  }
  setNameStatus('Saving…', false);
  MP.rename(cleaned);
  return true;
}
// Called by stage 17 when the authoritative own-name broadcast / rejection lands.
function onOwnNameChanged(name, statusText, isError) {
  if (characterNameInput && typeof name === 'string') characterNameInput.value = name;
  if (characterNameApply && characterNameInput) characterNameApply.disabled = !characterNameInput.value.trim();
  if (statusText) setNameStatus(statusText, !!isError);
}
function applyRenameRejected(msg) {
  setNameStatus((msg && msg.message) || 'Rename rejected.', true);
}
if (characterNameInput) {
  characterNameInput.addEventListener('input', () => {
    if (characterNameApply) characterNameApply.disabled = !characterNameInput.value.trim();
  });
  characterNameInput.addEventListener('keydown', (e) => {
    if (e.code === 'Enter' || e.code === 'NumpadEnter') { e.preventDefault(); e.stopPropagation(); applyCharacterRename(); }
    else if (e.code === 'Escape') { e.preventDefault(); e.stopPropagation(); closeOptions(); }
  });
}
if (characterNameApply) characterNameApply.addEventListener('click', (e) => { e.preventDefault(); applyCharacterRename(); });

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
    const inName = e.target === characterNameInput;
    if (e.code === 'Escape') { e.preventDefault(); closeOptions(); }
    else if (e.code === 'Enter' && inName) { e.preventDefault(); applyCharacterRename(); }
    else if (!inName && (e.code === 'Tab' || e.code === 'Space')) e.preventDefault();
    return; // dialog owns keyboard input; gameplay hotkeys are inactive
  }
  if (chatOpen) {
    // The focused #chat-input receives ordinary typed characters. Only the
    // chat controls are handled here; the game hotbar/movement stay inert.
    if (e.isComposing || e.keyCode === 229) return; // IME composition owns Enter
    // Keyboard scrolling of the open chat log: PageUp/PageDown step a page
    // (never less than 40 px), Home/End jump to oldest/newest. Arrow keys and
    // the caret inside the composer are untouched.
    if (e.code === 'PageUp' || e.code === 'PageDown' || e.code === 'Home' || e.code === 'End') {
      e.preventDefault();
      if (e.code === 'Home') chatLogEl.scrollTop = 0;
      else if (e.code === 'End') chatLogEl.scrollTop = chatLogEl.scrollHeight;
      else {
        const page = Math.max(CHAT_SCROLL_PAGE_MIN, chatLogEl.clientHeight - 32);
        chatLogEl.scrollTop += (e.code === 'PageDown' ? 1 : -1) * page;
      }
      return;
    }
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
  if (deployOverlayOpen()) {
    // Sleeping bag / Tool Cupboard hold-E radial or bag dialog: Esc cancels,
    // all other keys are inert while the overlay owns input. While the bag
    // name dialog's text field is focused, Space and printable keys belong to
    // the input (names may contain spaces) — only Tab stays trapped.
    const tgt = e.target;
    const typing = !!(tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'TEXTAREA'));
    if (e.code === 'Escape') {
      e.preventDefault();
      if (typeof cancelDeployOverlay === 'function') cancelDeployOverlay();
    } else if (e.code === 'Tab' || (e.code === 'Space' && !typing)) e.preventDefault();
    return;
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
      // Tool Cupboard and sleeping bag hold-E gestures: tap/hold resolves in
      // their own hold state machines (stage 13); non-owners get no radial.
      if (typeof tryCupboardHold === 'function' && tryCupboardHold()) return;
      if (typeof tryBagHold === 'function' && tryBagHold()) return;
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
  if (playerDead || craftOpen || furnaceOpen || furnaceRadialOpen || backpackOpen || chestOpen || chatOpen || codePadOpen || codeLockRadialOpen || deployOverlayOpen()) return; // death/dialogs own the pointer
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
    // Holding the Torch: right-click toggles its light on/off (no fuel); the
    // torch always starts off on equip and when switching away. Every other
    // item keeps the existing RMB behaviour (bow draw / hammer upgrade wheel /
    // build-piece wheel), so torch RMB cannot conflict with them.
    if (vmId === 'torch' && typeof toggleTorch === 'function') { e.preventDefault(); toggleTorch(); }
    else startBowDraw();
  }
});
