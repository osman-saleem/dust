// DUST Pose Editor — live editor for first-person held-item poses and item keyframes.
// The real game runs in an iframe with its animation loop frozen. All edits
// mutate the same stage-17b tables the game uses and render through the same
// deterministic preview functions, so the preview matches gameplay.
//
// The editor only owns ITEM data: the resting viewmodel pose (position/rotation)
// and additive, keyframed item animation (view offsets + movable model parts).
// There are no hand, grip or third-person avatar controls.
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const frame = $('tuner-frame');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const ITEM_ORDER = ['rifle', 'uzi', 'axe', 'pickaxe', 'bow', 'wood', 'stone', 'metal_ore', 'high_quality_metal_ore', 'sulfur_ore', 'build_plan', 'door', 'ladder', 'furnace', 'chest', 'small_chest', 'code_lock', 'arrow', 'rifle_bullets', '9mm_bullets', 'metal', 'high_quality_metal', 'sulfur', 'charcoal', 'gunpowder'];
  const state = { id: 'rifle', clip: '', time: 0, playing: false, loop: true, speed: 1, keyIndex: -1, partKey: '' };
  let win = null, tuner = null, ready = false;
  let current = null, names = {}, ids = [];
  let animData = {}, animKey = null, availableClips = [];
  let pending = false, pendingReselect = false, pendingRebuild = false;
  let bootFailed = false;
  let toastTimer = 0;
  let playbackRaf = 0, lastPlaybackTs = 0;
  const round = (v, d = 2) => Number(v).toFixed(d);
  const rad2deg = (r) => r * 180 / Math.PI;
  const deg2rad = (d) => d * Math.PI / 180;

  function setStatus(text, cls = '') { const el = $('status'); el.textContent = text; el.className = cls; }
  function toast(text, bad = false) {
    const el = $('toast'); el.textContent = text; el.classList.toggle('bad', !!bad); el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 3600);
  }
  const CLIP_LABELS = {
    swing_tool: 'Swing tool', bow_draw: 'Bow draw', bow_release: 'Bow release',
    reload_rifle: 'Reload — Rifle', fire_rifle: 'Fire — Rifle', reload_uzi: 'Reload — Uzi', fire_uzi: 'Fire — Uzi',
    draw_rifle: 'Draw — Rifle', draw_uzi: 'Draw — Uzi', draw_tool: 'Draw — Tool', draw_bow: 'Draw — Bow', draw_item: 'Draw — Item',
    carry_rifle: 'Carry cycle — Rifle', carry_uzi: 'Carry cycle — Uzi', carry_tool: 'Carry cycle — Tool', carry_bow: 'Carry cycle — Bow', carry_item: 'Carry cycle — Item',
  };
  function clipLabel(name) { return CLIP_LABELS[name] || String(name || '').replace(/_/g, ' '); }
  function mergeDeep(base, extra) {
    if (Array.isArray(extra)) return extra.slice();
    if (!extra || typeof extra !== 'object') return extra;
    const out = (base && typeof base === 'object' && !Array.isArray(base)) ? { ...base } : {};
    for (const k of Object.keys(extra)) {
      const v = extra[k];
      out[k] = v && typeof v === 'object' && !Array.isArray(v) ? mergeDeep(out[k], v) : (Array.isArray(v) ? v.slice() : v);
    }
    return out;
  }

  // `current` is the view of the selected item used to draw the controls:
  //   viewPose  the item's resting default pose (always editable)
  //   parts     default part tracks merged with the selected key's part tracks
  //   keyOffset additive position/rotation of the selected key (when __keyMode)
  function refreshCurrent() {
    if (!tuner) return null;
    const base = tuner.state(state.id);
    animData = tuner.animList(state.id) || {};
    availableClips = tuner.animClips(state.id) || [];
    if (state.clip && !availableClips.includes(state.clip)) { state.clip = ''; state.keyIndex = -1; state.playing = false; state.time = 0; state.partKey = ''; }
    animKey = null;
    if (state.clip) {
      const keys = animData[state.clip] || [];
      if (state.keyIndex >= keys.length) state.keyIndex = -1;
      if (state.keyIndex >= 0) animKey = keys[state.keyIndex] || null;
    } else state.keyIndex = -1;
    const defaultParts = (base.parts && base.parts.view) || {};
    current = {
      ...base,
      viewPose: { p: base.viewPose.p.slice(), r: base.viewPose.r.slice() },
      parts: mergeDeep({}, defaultParts),
      keyOffset: null, keyParts: null, __keyMode: false,
    };
    if (animKey) {
      const kp = animKey.pose || {};
      const off = kp.viewOffset || {};
      current.keyOffset = {
        p: Array.isArray(off.p) && off.p.length === 3 ? off.p.slice(0, 3) : [0, 0, 0],
        r: Array.isArray(off.r) && off.r.length === 3 ? off.r.slice(0, 3) : [0, 0, 0],
      };
      current.keyParts = kp.parts || {};
      current.parts = mergeDeep(mergeDeep({}, defaultParts), current.keyParts);
      current.__keyMode = true;
      current.__keyTime = animKey.t;
    }
    if (!current.__keyMode) state.partKey = '';
    return current;
  }
  const isKeyMode = () => !!(animKey && state.clip && state.keyIndex >= 0 && current && current.__keyMode);

  // Default pose is always the item's resting pose, even while a key is selected.
  function applyViewPosePatch(patch) {
    tuner.setViewPose(state.id, patch);
  }
  // Keyframe offsets are additive on top of the clip's own item animation.
  function applyKeyOffsetPatch(patch) {
    if (!isKeyMode() || !current || !current.keyOffset) return;
    // Merge against the live key (not the last rendered snapshot) so two
    // sliders changed between animation frames never overwrite each other.
    const liveKeys = (tuner.animList(state.id)[state.clip]) || [];
    const liveKey = liveKeys[state.keyIndex];
    const liveOff = (liveKey && liveKey.pose && liveKey.pose.viewOffset) || {};
    const curP = Array.isArray(liveOff.p) && liveOff.p.length === 3 ? liveOff.p : [0, 0, 0];
    const curR = Array.isArray(liveOff.r) && liveOff.r.length === 3 ? liveOff.r : [0, 0, 0];
    const p = patch.p ? patch.p.slice() : curP.slice();
    const r = patch.r ? patch.r.slice() : curR.slice();
    tuner.animPatchKey(state.id, state.clip, state.keyIndex, { viewOffset: { p, r } });
  }
  function applyPartPatch(key, patch) {
    if (!key || !isKeyMode()) return;
    tuner.animPatchKey(state.id, state.clip, state.keyIndex, { parts: { [key]: patch } });
  }
  function escapeAttr(s) { return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;'); }
  function opts(list, chosen) { return list.map(([v, l]) => `<option value="${escapeAttr(v)}"${v === chosen ? ' selected' : ''}>${l}</option>`).join(''); }
  function vecHtml(vec, key, step = 0.001, decimals = 3, min = -1.5, max = 1.5, labels = ['X', 'Y', 'Z']) {
    const arr = Array.isArray(vec) ? vec : [];
    return labels.map((label, i) => {
      const val = round(clamp(Number(arr[i]) || 0, min, max), decimals);
      return `<label class="slider-row"><span class="axis-tag">${label}</span><input type="range" min="${min}" max="${max}" step="${step}" data-vec="${key}" data-axis="${i}" data-decimals="${decimals}" value="${val}" aria-label="${key} ${label}"><output>${val}</output></label>`;
    }).join('');
  }
  function syncOutputs(root) {
    for (const inp of root.querySelectorAll('input[type=range]')) {
      const out = inp.parentElement && inp.parentElement.querySelector('output');
      if (!out) continue;
      out.textContent = inp.dataset.decimals != null ? round(Number(inp.value), Number(inp.dataset.decimals)) : inp.value;
    }
  }
  function wireVec(container, key, onApply) {
    const inputs = [...container.querySelectorAll(`input[data-vec="${key}"]`)];
    if (!inputs.length) return;
    const apply = () => {
      const v = inputs.map((i) => Number(i.value));
      if (v.some((n) => !Number.isFinite(n))) return;
      onApply(v);
      queueRender(false, false);
    };
    for (const inp of inputs) inp.addEventListener('input', () => { syncOutputs(container); apply(); });
  }

  function fitFrame() {
    // Keep the preview at the game's native 16:9 composition; letterbox inside
    // the stage instead of letting a narrower iframe crop the held item.
    const stage = $('stage'), r = stage.getBoundingClientRect();
    if (!r.width || !r.height) return;
    let w = r.width, h = w * 9 / 16;
    if (h > r.height) { h = r.height; w = h * 16 / 9; }
    frame.style.width = Math.round(w) + 'px'; frame.style.height = Math.round(h) + 'px';
    frame.style.left = Math.round((r.width - w) / 2) + 'px'; frame.style.top = Math.round((r.height - h) / 2) + 'px';
    frame.style.right = 'auto'; frame.style.bottom = 'auto';
  }

  async function waitForGame() {
    for (let i = 0; i < 900; i++) {
      let w = null;
      try { w = frame.contentWindow; } catch (e) {}
      if (w) {
        try {
          if (w.__island && w.__island.operator && w.__island.multiplayer && w.__operatorPoseTuner) return w;
          const err = w.document && w.document.getElementById('error-banner');
          if (err && err.textContent) setStatus('Game load error: ' + err.textContent.slice(0, 180), 'bad');
        } catch (e) { /* frame still navigating */ }
      }
      if (i === 30) setStatus('Loading gameplay runtime… (software rendering can be slow)');
      await sleep(150);
    }
    throw new Error('The preview game did not become ready in time.');
  }
  async function waitForLoopStop(w) {
    w.requestAnimationFrame = () => 0;
    let last = -1, stable = 0;
    for (let i = 0; i < 60; i++) {
      await sleep(100);
      let f = -1;
      try { f = w.__island.renderer.info.render.frame; } catch (e) {}
      if (f === last) stable++; else { stable = 0; last = f; }
      if (stable >= 3) return;
    }
  }

  async function boot() {
    try {
      win = await waitForGame();
      tuner = win.__operatorPoseTuner;
      setStatus('Preparing frozen preview…');
      fitFrame();
      const doc = win.document;
      const style = doc.createElement('style');
      style.id = 'pose-tuner-hide-game-ui';
      style.textContent = `
        #overlay,#multiplayer-hud,#crosshair,#gun-crosshair,#inv-title,#inv-upper,#hotbar,#vitals,#equip-panel,
        #equip-title,#equip-slots,#equip-hint,#pickup,#drag-ghost,#crafting-ui,#furnace-ui,#backpack-ui,#options,
        #death-screen,#radial,#build-hud,#chat-log,#chat-box,#chat-input,#chat-history,#chat-panel,#chat-messages,
        [id*="chat-line"],[class*="chat-line"],[id*="damage"],#hint,#prompt { display:none!important; }
        html,body { margin:0!important; width:100%!important; height:100%!important; overflow:hidden!important; background:#0b100e!important; }
        canvas { display:block!important; width:100vw!important; height:100vh!important; }
      `;
      doc.head.appendChild(style);
      const I = win.__island, T = win.THREE;
      I.scene.add(new T.AmbientLight(0xffffff, 0.9));
      const key = new T.DirectionalLight(0xfff1dc, 2.25); key.position.set(4, 8, 5); I.scene.add(key);
      const fill = new T.DirectionalLight(0xbcd4ff, 1.3); fill.position.set(-4, 5, -3); I.scene.add(fill);
      // Rejoining a saved profile can restore a persisted coordinate (the tuner
      // never walks around, so an older save may hold 0,0,0 under the sea).
      // Always start the preview at the island's actual spawn point.
      try {
        // Wait for the welcome/profile-restore packet first; it arrives shortly
        // after the island facade is exposed and would otherwise overwrite our warp.
        for (let i = 0; i < 80 && !(I.multiplayer && I.multiplayer.online); i++) await sleep(100);
        await sleep(250);
        const sp = JSON.parse(win.eval('JSON.stringify(typeof SPAWN !== "undefined" ? SPAWN : null)'));
        if (sp && Number.isFinite(sp[0])) I.warp(sp[0], sp[2]);
      } catch (e) { /* SPAWN not readable; the loaded position is still usable */ }
      await waitForLoopStop(win);

      const s0 = tuner.state('rifle');
      ids = ITEM_ORDER.filter((id) => s0.holdables.includes(id));
      for (const id of s0.holdables) if (!ids.includes(id)) ids.push(id);
      for (const id of ids) names[id] = { name: (I.items[id] && I.items[id].name) || id };
      const countEl = $('item-count'); if (countEl) countEl.textContent = ids.length + ' holdables';
      buildStaticSelectors();
      wireStaticControls();
      ready = true;
      $('stage-veil').classList.add('hidden');
      $('loading-note').style.display = 'none';
      setStatus('Preview ready · loop frozen · editing first-person item poses');
      await renderNow(true, true);
      window.__poseTunerReady = true;
    } catch (e) {
      bootFailed = true;
      console.error(e);
      setStatus('Editor failed: ' + (e && e.message ? e.message : e), 'bad');
      $('stage-veil').innerHTML = '<b>COULD NOT START PREVIEW</b><span>' + String(e && e.message ? e.message : e) + '</span>';
    }
  }

  function buildStaticSelectors() {
    const itemSel = $('item-select');
    itemSel.innerHTML = ids.map((id) => `<option value="${escapeAttr(id)}">${escapeAttr(names[id].name)} — ${escapeAttr(id)}</option>`).join('');
    itemSel.value = state.id;
  }

  function wireStaticControls() {
    $('item-select').addEventListener('change', (e) => {
      stopPlayback();
      state.id = e.target.value;
      state.clip = ''; state.time = 0; state.keyIndex = -1; state.partKey = '';
      animKey = null;
      queueRender(true, true);
    });
    $('reset-item').addEventListener('click', () => {
      stopPlayback(); tuner.resetItem(state.id);
      state.clip = ''; state.time = 0; state.keyIndex = -1; state.partKey = ''; animKey = null;
      refreshCurrent(); queueRender(false, true);
      toast('Reset ' + names[state.id].name + ' to its code default: resting pose, keyframes and part tracks.');
    });
    $('reset-all').addEventListener('click', () => {
      stopPlayback(); tuner.resetAll();
      state.clip = ''; state.time = 0; state.keyIndex = -1; state.partKey = ''; animKey = null;
      refreshCurrent(); queueRender(false, true);
      toast('Reset every item pose, keyframe and part track. The saved browser override is unchanged.');
    });
    $('save-local').addEventListener('click', () => { tuner.saveLocal(); refreshCurrent(); updateOverrideBadge(); scheduleJsonPreview(); toast('Saved in this browser. It now applies in normal play on reload. Use Download overrides JSON to ship it.'); });
    $('forget-local').addEventListener('click', () => { tuner.clearLocal(); refreshCurrent(); updateOverrideBadge(); toast('Browser save removed. The preview still shows your edits until this page is reloaded.'); });
    $('export-json').addEventListener('click', exportJson);
    $('import-json').addEventListener('click', () => $('import-file').click());
    $('import-file').addEventListener('change', importJson);
    $('copy-json').addEventListener('click', copyJson);
    window.addEventListener('resize', () => { fitFrame(); queueRender(false, false); });
  }

  function updateOverrideBadge() { $('override-badge').classList.toggle('on', !!(current && current.hasLocal)); }
  function scheduleJsonPreview() {
    try { $('json-preview').value = JSON.stringify(tuner.exportConfig(), null, 1); } catch (e) {}
  }
  async function copyJson() {
    const ta = $('json-preview'); ta.focus(); ta.select();
    try { await navigator.clipboard.writeText(ta.value); toast('Pose JSON copied to clipboard.'); }
    catch (e) { try { document.execCommand('copy'); toast('Pose JSON copied.'); } catch (e2) { toast('Clipboard unavailable — select the text and copy manually.', true); } }
  }
  function exportJson() {
    const blob = new Blob([JSON.stringify(tuner.exportConfig(), null, 1) + '\n'], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'operator_grip_overrides.json'; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
    toast('Downloaded operator_grip_overrides.json — replace assets/operator/operator_grip_overrides.json to ship it.');
  }
  async function importJson(e) {
    const file = e.target.files && e.target.files[0]; e.target.value = '';
    if (!file) return;
    try {
      const raw = JSON.parse(await file.text());
      if (!raw || typeof raw !== 'object') throw new Error('Expected a JSON object');
      tuner.applyConfig(raw);
      stopPlayback(); state.clip = ''; state.time = 0; state.keyIndex = -1; state.partKey = ''; animKey = null;
      refreshCurrent();
      queueRender(false, true);
      toast('Imported ' + file.name + ' into the preview. Use Save in this browser to keep it locally.');
    } catch (err) { toast('Import failed: ' + (err.message || err), true); }
  }

  function queueRender(reselect = false, rebuild = false) {
    if (!ready) return;
    if (state.playing) stopPlayback();
    pendingReselect = pendingReselect || !!reselect;
    pendingRebuild = pendingRebuild || !!rebuild;
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => {
      pending = false;
      const rs = pendingReselect, rb = pendingRebuild; pendingReselect = pendingRebuild = false;
      renderNow(rs, rb);
    });
  }

  async function renderNow(reselect = false, rebuild = false) {
    if (!ready || !tuner) return;
    try {
      if (reselect) {
        stopPlayback();
        tuner.setClip(null, 0);
        tuner.select(state.id);
      }
      if (state.clip) tuner.setClip(state.clip, state.time); else tuner.setClip(null, 0);
      tuner.fp();
      refreshCurrent();
      if (rebuild || !current) buildDynamicControls(); else { scheduleJsonPreview(); updateOverrideBadge(); updateAnimTransportUi(); }
      $('status').className = 'ok';
      setStatus('Preview ready · loop frozen · ' + (current.hasLocal ? 'browser override loaded' : 'code defaults loaded'));
      window.__poseTunerReady = true;
    } catch (e) {
      console.error(e);
      setStatus('Preview error: ' + (e && e.message ? e.message : e), 'bad');
    }
  }

  function buildDynamicControls() {
    if (!current) return;
    $('item-select').value = state.id;
    buildAnimSection();
    buildPartsSection();
    buildPoseSection();
    scheduleJsonPreview(); updateOverrideBadge();
  }

  function updateAnimTransportUi() {
    if (!state.clip) return;
    const timeEl = $('anim-time'), out = $('anim-time-out'), pb = $('anim-play');
    if (timeEl && document.activeElement !== timeEl) timeEl.value = String(state.time);
    if (out) out.textContent = round(state.time * 100, 1) + '%';
    if (pb) pb.textContent = state.playing ? '❚❚ Pause' : '▶ Play';
  }
  function stopPlayback() {
    state.playing = false;
    if (playbackRaf) { cancelAnimationFrame(playbackRaf); playbackRaf = 0; }
  }
  function startPlaybackLoop() {
    if (playbackRaf) return;
    lastPlaybackTs = performance.now();
    const tick = (now) => {
      playbackRaf = 0;
      if (!state.playing || !state.clip) return;
      const dt = clamp((now - lastPlaybackTs) / 1000, 0, 0.1); lastPlaybackTs = now;
      const dur = Math.max(0.05, Number(tuner.animDuration && tuner.animDuration(state.clip)) || 1);
      let t = state.time + dt * state.speed / dur;
      if (t >= 1) { if (state.loop) t -= Math.floor(t); else { t = 1; state.playing = false; } }
      state.time = clamp(t, 0, 1);
      renderNow(false, false);
      if (state.playing) playbackRaf = requestAnimationFrame(tick);
      else { refreshCurrent(); buildDynamicControls(); }
    };
    playbackRaf = requestAnimationFrame(tick);
  }
  function setPlaying(v) {
    if (!state.clip) return;
    if (v) {
      state.playing = true; state.keyIndex = -1; animKey = null; state.partKey = '';
      refreshCurrent(); buildDynamicControls();
      lastPlaybackTs = performance.now(); startPlaybackLoop();
    } else {
      stopPlayback(); refreshCurrent(); buildDynamicControls();
    }
  }

  function buildAnimSection() {
    const el = $('anim-card'); if (!el) return;
    const keys = state.clip && animData[state.clip] ? animData[state.clip] : [];
    const clipOptions = [['', 'Default hold — authored item motion']];
    for (const c of availableClips) clipOptions.push([c, clipLabel(c)]);
    let h = `<div class="section-head"><span>KEYFRAME EDITOR</span><small>clip playback · item keyframes</small></div>`;
    h += `<label><span class="tiny-label">ANIMATION CLIP</span><select id="anim-clip-select">${opts(clipOptions, state.clip)}</select></label>`;
    if (!state.clip) {
      h += `<div class="subnote" style="margin-top:7px">The item plays its normal first-person motion: the default item pose below, plus the game's own sway, recoil, bow and swing animation. Pick a clip above to add keyframes that offset the item's position and rotation during that clip.</div>`;
    } else {
      h += `<div class="transport-row"><button type="button" class="btn primary" id="anim-play">${state.playing ? '❚❚ Pause' : '▶ Play'}</button><label class="check"><input type="checkbox" id="anim-loop"${state.loop ? ' checked' : ''}> Loop</label><label class="grow"><span class="tiny-label">SPEED</span><select id="anim-speed">${[0.25, 0.5, 1, 1.5, 2].map((s) => `<option value="${s}"${s === state.speed ? ' selected' : ''}>${s}×</option>`).join('')}</select></label></div>`;
      h += `<div class="field-label">CLIP TIME <small>normalised 0–100%</small></div><div class="slider-single"><input id="anim-time" type="range" min="0" max="1" step="0.001" value="${round(state.time, 3)}" aria-label="Animation clip time"><output id="anim-time-out">${round(state.time * 100, 1)}%</output></div>`;
      h += `<div class="key-timeline" id="anim-keys">`;
      if (!keys.length) h += `<span class="key-empty">No keyframes yet — the clip plays as authored. Add a key at the current time to start offsetting this item's motion.</span>`;
      else keys.forEach((k, i) => { h += `<button type="button" class="key-chip${i === state.keyIndex ? ' active' : ''}" data-key-index="${i}" title="Edit keyframe at ${round(k.t * 100, 1)}%">◆ ${round(k.t * 100, 1)}%</button>`; });
      h += `</div>`;
      h += `<div class="row"><button type="button" class="btn primary mini-btn" id="anim-add-key">+ Add key at time</button><button type="button" class="btn mini-btn" id="anim-del-key"${state.keyIndex >= 0 ? '' : ' disabled'}>Delete selected key</button><button type="button" class="btn mini-btn danger" id="anim-clear-clip">Clear clip keys</button></div>`;
      let st;
      if (state.keyIndex >= 0 && keys[state.keyIndex]) st = `Editing keyframe ${state.keyIndex + 1}/${keys.length} at ${round(keys[state.keyIndex].t * 100, 1)}% — adjust this key's offsets below, or its movable parts in the card underneath. The preview is parked at this key's time.`;
      else if (keys.length) st = `Playing this clip with ${keys.length} keyframe${keys.length === 1 ? '' : 's'}. Click a ◆ chip to edit that keyframe; with no chip selected the clip plays as authored with no key offset.`;
      else st = `Playing the clip as authored. Add a key at the current time to start offsetting the item's motion.`;
      h += `<div id="anim-status">${st}</div>`;
      if (state.keyIndex >= 0 && keys[state.keyIndex] && current && current.__keyMode) {
        const off = current.keyOffset || { p: [0, 0, 0], r: [0, 0, 0] };
        h += `<div class="key-offset">`;
        h += `<div class="field-label">KEY POSITION OFFSET <small>metres · added to the animated pose</small></div><div class="vec-grid">${vecHtml(off.p, 'key-p', 0.001, 3, -1.5, 1.5)}</div>`;
        h += `<div class="field-label">KEY ROTATION OFFSET <small>degrees · added to the animated pose</small></div><div class="vec-grid">${vecHtml(off.r.map(rad2deg), 'key-r', 0.1, 2, -180, 180)}</div>`;
        h += `<div class="subnote">Offsets are interpolated linearly between this clip's keys and added on top of its own item animation. A zero key leaves the animation unchanged.</div>`;
        h += `<div class="row" style="margin-top:7px"><button type="button" class="btn mini-btn" id="anim-zero-key">Zero this key's offset</button></div>`;
        h += `</div>`;
      }
    }
    h += `<div class="subnote">Keyframes only move the held item: positional/rotational offsets plus movable model parts. The game's own item animation keeps playing underneath; keys are stored per item and per clip.</div>`;
    el.innerHTML = h;

    const clipSel = el.querySelector('#anim-clip-select');
    clipSel.addEventListener('change', (e) => {
      stopPlayback(); state.clip = e.target.value; state.keyIndex = -1; state.time = 0; animKey = null; state.partKey = '';
      queueRender(false, true);
    });
    if (!state.clip) return;
    el.querySelector('#anim-play').addEventListener('click', () => setPlaying(!state.playing));
    el.querySelector('#anim-loop').addEventListener('change', (e) => { state.loop = e.target.checked; });
    el.querySelector('#anim-speed').addEventListener('change', (e) => { state.speed = Number(e.target.value) || 1; });
    el.querySelector('#anim-time').addEventListener('input', (e) => {
      const hadKey = state.keyIndex >= 0;
      stopPlayback(); state.time = clamp(Number(e.target.value) || 0, 0, 1);
      const out = $('anim-time-out'); if (out) out.textContent = round(state.time * 100, 1) + '%';
      if (hadKey) { state.keyIndex = -1; animKey = null; state.partKey = ''; }
      queueRender(false, hadKey);
    });
    for (const chip of el.querySelectorAll('.key-chip')) chip.addEventListener('click', () => {
      const idx = Number(chip.dataset.keyIndex); const k = keys[idx]; if (!k) return;
      stopPlayback(); state.keyIndex = idx; state.time = k.t; state.partKey = '';
      queueRender(false, true);
    });
    el.querySelector('#anim-add-key').addEventListener('click', () => {
      if (!state.clip) return;
      stopPlayback();
      const existing = keys.findIndex((k) => Math.abs(k.t - state.time) < 1e-4);
      if (existing >= 0) { state.keyIndex = existing; state.time = keys[existing].t; state.partKey = ''; queueRender(false, true); toast('A keyframe already exists here — selected it for editing.'); return; }
      const idx = tuner.animSetKey(state.id, state.clip, state.time, null);
      if (idx < 0) { toast('Could not add a keyframe here.', true); return; }
      state.keyIndex = idx; state.partKey = ''; refreshCurrent(); queueRender(false, true);
      toast('Keyframe added with a zero offset — the animation is unchanged until you adjust the KEYFRAME OFFSETS below.');
    });
    el.querySelector('#anim-del-key').addEventListener('click', () => {
      if (state.keyIndex < 0) return;
      stopPlayback();
      if (tuner.animDeleteKey(state.id, state.clip, state.keyIndex)) { state.keyIndex = -1; state.partKey = ''; animKey = null; queueRender(false, true); toast('Keyframe deleted.'); }
    });
    el.querySelector('#anim-clear-clip').addEventListener('click', () => {
      stopPlayback(); tuner.animClearClip(state.id, state.clip); state.keyIndex = -1; state.partKey = ''; animKey = null; queueRender(false, true); toast('Cleared all keyframes for this clip.');
    });
    const zeroBtn = el.querySelector('#anim-zero-key');
    if (zeroBtn) zeroBtn.addEventListener('click', () => {
      if (!isKeyMode()) return;
      stopPlayback();
      tuner.animPatchKey(state.id, state.clip, state.keyIndex, { viewOffset: { p: [0, 0, 0], r: [0, 0, 0] } });
      queueRender(false, true);
      toast('Keyframe offset zeroed — this key no longer changes the animation.');
    });
    wireVec(el, 'key-p', (v) => applyKeyOffsetPatch({ p: v }));
    wireVec(el, 'key-r', (v) => applyKeyOffsetPatch({ r: v.map(deg2rad) }));
  }

  // Movable parts are edited per keyframe: this card only exists while a key is
  // selected and writes its offsets into that key's `pose.parts` track.
  function buildPartsSection() {
    const el = $('parts-card'); if (!el) return;
    if (!isKeyMode()) { el.style.display = 'none'; el.innerHTML = ''; state.partKey = ''; return; }
    el.style.display = '';
    const parts = current.parts || {};
    const keyParts = current.keyParts || {};
    const pg = tuner.partGroups(state.id) || { special: [], groups: [] };
    const labels = {};
    for (const sp of pg.special) labels[sp.key] = sp.label;
    for (const g of pg.groups) if (!(g.key in labels)) labels[g.key] = g.key;
    for (const k of Object.keys(parts)) if (!(k in labels)) labels[k] = k;
    if (state.partKey && !(state.partKey in parts) && !(state.partKey in labels)) state.partKey = '';
    let h = `<div class="section-head"><span>KEYFRAME MOVABLE PARTS</span><small>model-local · this key only</small></div>`;
    h += `<div class="hint-line">Animate named pieces of this item's 3D model at this keyframe — bowstring nock, magazine, barrel/bolt parts, anything with a node-name prefix. Tracks are model-local offsets from the part's rest transform.</div>`;
    let optionHtml = `<option value="">— choose a part / node prefix —</option>`;
    const seen = new Set();
    for (const sp of pg.special) {
      optionHtml += `<option value="${escapeAttr(sp.key)}"${state.partKey === sp.key ? ' selected' : ''}>${escapeAttr(sp.label)}${(sp.key in keyParts) ? ' [keyed]' : ''}</option>`;
      seen.add(sp.key);
    }
    for (const k of Object.keys(parts)) if (!seen.has(k)) {
      optionHtml += `<option value="${escapeAttr(k)}"${state.partKey === k ? ' selected' : ''}>${escapeAttr(labels[k] || k)}${(k in keyParts) ? ' [keyed]' : ''}</option>`;
      seen.add(k);
    }
    for (const g of pg.groups) if (!seen.has(g.key)) {
      optionHtml += `<option value="${escapeAttr(g.key)}"${state.partKey === g.key ? ' selected' : ''}>${escapeAttr(g.key)} — ${g.count} nodes${(g.key in keyParts) ? ' [keyed]' : ''}</option>`;
      seen.add(g.key);
    }
    h += `<label><span class="tiny-label">PART / NODE PREFIX</span><select id="part-select">${optionHtml}</select></label>`;
    if (state.partKey) {
      const pose = parts[state.partKey] || { p: [0, 0, 0], r: [0, 0, 0] };
      const isNock = state.partKey === '@bow-nock';
      h += `<div class="field-label">PART POSITION OFFSET <small>model-local units · X right · Y up · Z depth</small></div><div class="vec-grid">${vecHtml(pose.p || [0, 0, 0], 'part-p', 0.005, 3, -1.5, 1.5)}</div>`;
      if (isNock) {
        h += `<div class="subnote">Bowstring nock: this position is an offset from the rest chord in bow-local units. It reshapes both string halves and sets the bow's string nock. Keyframe it across <code>bow_draw</code> / <code>bow_release</code> to author the pull.</div>`;
      } else {
        h += `<div class="field-label">PART ROTATION OFFSET <small>degrees · Euler XYZ · model-local axes</small></div><div class="vec-grid">${vecHtml((pose.r || [0, 0, 0]).map(rad2deg), 'part-r', 0.5, 1, -180, 180)}</div>`;
        h += `<div class="subnote">All nodes matching this prefix move as one rigid part around their shared pivot. Pick a longer prefix to isolate one piece. If two active part tracks share nodes, the later-listed prefix wins.</div>`;
      }
      h += `<div class="row" style="margin-top:7px"><button type="button" class="btn mini-btn danger" id="part-remove">Remove from this keyframe</button></div>`;
    } else {
      h += `<div class="subnote">Pick a part above to add its track to this keyframe. Whole rifle magazine family: <code>SR_Mag</code>; single pieces use a longer prefix. Bow string pull point: <em>Bow string nock</em>.</div>`;
    }
    el.innerHTML = h;
    const sel = el.querySelector('#part-select');
    sel.addEventListener('change', () => {
      stopPlayback(); state.partKey = sel.value;
      if (state.partKey && !(state.partKey in keyParts)) {
        const seed = parts[state.partKey] || { p: [0, 0, 0], r: [0, 0, 0] };
        applyPartPatch(state.partKey, { p: (seed.p || [0, 0, 0]).slice(), r: (seed.r || [0, 0, 0]).slice() });
      }
      queueRender(false, true);
    });
    if (!state.partKey) return;
    const isNock = state.partKey === '@bow-nock';
    wireVec(el, 'part-p', (v) => applyPartPatch(state.partKey, { p: v }));
    if (!isNock) wireVec(el, 'part-r', (v) => applyPartPatch(state.partKey, { r: v.map(deg2rad) }));
    el.querySelector('#part-remove').addEventListener('click', () => {
      stopPlayback();
      tuner.animRemoveKeyPart(state.id, state.clip, state.keyIndex, state.partKey);
      state.partKey = ''; queueRender(false, true); toast('Part track removed from this keyframe.');
    });
  }

  // The only static pose controls in the editor: the item's resting position
  // and rotation in first-person camera space.
  function buildPoseSection() {
    const el = $('pose-card'), s = current, vp = s.viewPose || { p: [0, 0, 0], r: [0, 0, 0] };
    let h = `<div class="section-head"><span>DEFAULT ITEM POSE</span><small>first-person camera space</small></div>`;
    h += `<div class="hint-line">Where this item sits and turns in your first-person view by default. Position is camera-local metres (+X right, +Y up, −Z forward); rotation is Euler XYZ in degrees. Sway, recoil, bow aim and tool swings still play on top.</div>`;
    h += `<div class="field-label">POSITION <small>camera-local metres</small></div><div class="vec-grid">${vecHtml(vp.p, 'view-p', 0.001, 3, -1.5, 1.5)}</div>`;
    h += `<div class="field-label">ROTATION <small>degrees · Euler XYZ</small></div><div class="vec-grid">${vecHtml(vp.r.map(rad2deg), 'view-r', 0.1, 2, -180, 180)}</div>`;
    if (s.__keyMode) h += `<div class="subnote" style="color:#d7bd7d">A keyframe is selected above. These sliders always edit the item's resting default; the keyframe's own additive offsets are in the Keyframe Editor.</div>`;
    h += `<div class="subnote">Stored per item: <code>GUN_VIEW_POSES</code> rest for Rifle and Uzi, <code>VM_BOW_REST</code> for Bow, and <code>ITEM_VIEWMODEL_POSES</code> for every other holdable.</div>`;
    el.innerHTML = h;
    wireVec(el, 'view-p', (v) => applyViewPosePatch({ p: v }));
    wireVec(el, 'view-r', (v) => applyViewPosePatch({ r: v.map(deg2rad) }));
  }

  // Exposed for automated probes and curious users; the UI itself only uses DOM events.
  window.poseTuner = {
    state, get win() { return win; }, get tuner() { return tuner; }, get current() { return current; }, get ready() { return ready; },
    renderNow, queueRender, exportJson,
  };
  boot();
})();
