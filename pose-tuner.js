// DUST Pose Editor — live editor for first-person held-item poses and item keyframes.
// The real game runs in an iframe with its animation loop frozen. All edits
// mutate the same stage-17b tables the game uses and render through the same
// deterministic preview functions, so the preview matches gameplay.
//
// The editor only owns ITEM data: the resting viewmodel pose (position/rotation)
// and keyframed item animation. Built-in swing/bow keys are shown alongside
// authored edits; the stored override is an additive layer over those stock
// animations plus absolute movable-part transforms. There are no hand, grip or
// third-person avatar controls.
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
  //   viewPose   the item's resting default pose (always editable)
  //   parts      default + built-in + keyed part transforms
  //   keyOffset  the stored additive override on the selected key
  //   keyPose    the resulting absolute pose shown by the sliders (stock + override)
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
      keyOffset: null, keyPose: null, stockParts: null, keyParts: null, __keyMode: false,
    };
    if (animKey) {
      const kp = animKey.pose || {};
      const off = kp.viewOffset || {};
      current.keyOffset = {
        p: Array.isArray(off.p) && off.p.length === 3 ? off.p.slice(0, 3) : [0, 0, 0],
        r: Array.isArray(off.r) && off.r.length === 3 ? off.r.slice(0, 3) : [0, 0, 0],
        s: Array.isArray(off.s) && off.s.length === 3 ? off.s.slice(0, 3) : [0, 0, 0],
      };
      const stock = tuner.animStockPose(state.id, state.clip, animKey.t) || { p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1] };
      current.keyPose = {
        p: stock.p.map((n, i) => n + current.keyOffset.p[i]),
        r: stock.r.map((n, i) => n + current.keyOffset.r[i]),
        s: stock.s.map((n, i) => n + current.keyOffset.s[i]),
      };
      current.stockParts = tuner.animStockParts(state.id, state.clip, animKey.t) || {};
      current.keyParts = kp.parts || {};
      current.parts = mergeDeep(mergeDeep(mergeDeep({}, defaultParts), current.stockParts), current.keyParts);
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
  // The sliders show the resulting absolute item pose. The saved override is
  // the difference from the built-in motion at this key's time, so dragging a
  // stock key edits it without baking or changing any untouched stock keys.
  function applyKeyPosePatch(patch) {
    if (!isKeyMode() || !current || !current.keyOffset) return;
    // Merge against the live key (not the last rendered snapshot) so two
    // sliders changed between animation frames never overwrite each other.
    const liveKeys = (tuner.animList(state.id)[state.clip]) || [];
    const liveKey = liveKeys[state.keyIndex];
    const liveOff = (liveKey && liveKey.pose && liveKey.pose.viewOffset) || {};
    const curP = Array.isArray(liveOff.p) && liveOff.p.length === 3 ? liveOff.p : [0, 0, 0];
    const curR = Array.isArray(liveOff.r) && liveOff.r.length === 3 ? liveOff.r : [0, 0, 0];
    const curS = Array.isArray(liveOff.s) && liveOff.s.length === 3 ? liveOff.s : [0, 0, 0];
    const stock = tuner.animStockPose(state.id, state.clip, liveKey.t) || { p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1] };
    const p = patch.p ? patch.p.map((n, i) => n - stock.p[i]) : curP.slice();
    const r = patch.r ? patch.r.map((n, i) => n - stock.r[i]) : curR.slice();
    const s = patch.s ? patch.s.map((n, i) => n - stock.s[i]) : curS.slice();
    const out = { p, r };
    if (Array.isArray(liveOff.s) || patch.s) out.s = s;
    tuner.animPatchKey(state.id, state.clip, state.keyIndex, { viewOffset: out });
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
    const timeline = state.clip ? (tuner.animTimeline(state.id, state.clip) || []) : [];
    const stockCount = timeline.filter((e) => e.stock).length;
    const customCount = timeline.filter((e) => !e.stock).length;
    const selectedEntry = timeline.find((e) => e.index >= 0 && e.index === state.keyIndex) || null;
    const selectedIsStock = !!(selectedEntry && selectedEntry.stock);
    const clipOptions = [['', 'Default hold — authored item motion']];
    for (const c of availableClips) clipOptions.push([c, clipLabel(c)]);
    let h = `<div class="section-head"><span>KEYFRAME EDITOR</span><small>clip playback · item keyframes</small></div>`;
    h += `<label><span class="tiny-label">ANIMATION CLIP</span><select id="anim-clip-select">${opts(clipOptions, state.clip)}</select></label>`;
    if (!state.clip) {
      h += `<div class="subnote" style="margin-top:7px">The item plays its normal first-person motion: the default item pose below, plus the game's own sway, recoil, bow and swing animation. Pick a clip above to see its built-in keyframes and edit them, or add keys to any clip.</div>`;
    } else {
      h += `<div class="transport-row"><button type="button" class="btn primary" id="anim-play">${state.playing ? '❚❚ Pause' : '▶ Play'}</button><label class="check"><input type="checkbox" id="anim-loop"${state.loop ? ' checked' : ''}> Loop</label><label class="grow"><span class="tiny-label">SPEED</span><select id="anim-speed">${[0.25, 0.5, 1, 1.5, 2].map((s) => `<option value="${s}"${s === state.speed ? ' selected' : ''}>${s}×</option>`).join('')}</select></label></div>`;
      h += `<div class="field-label">CLIP TIME <small>normalised 0–100%</small></div><div class="slider-single"><input id="anim-time" type="range" min="0" max="1" step="0.001" value="${round(state.time, 3)}" aria-label="Animation clip time"><output id="anim-time-out">${round(state.time * 100, 1)}%</output></div>`;
      h += `<div class="key-timeline" id="anim-keys">`;
      if (!timeline.length) h += `<span class="key-empty">No built-in item motion for this clip yet — add a key at the current time to start authoring this item's animation.</span>`;
      else timeline.forEach((e) => {
        const active = e.index >= 0 && e.index === state.keyIndex;
        const cls = `key-chip${active ? ' active' : ''}${e.stock ? ' stock' : ''}${e.stock && e.edited ? ' edited' : ''}`;
        const label = e.stock ? e.label : 'Custom';
        const mark = e.stock && e.edited ? ' <span class="edited-mark">edited</span>' : '';
        h += `<button type="button" class="${cls}" data-key-index="${e.index}" data-key-t="${e.t}" title="${e.stock ? 'Built-in' : 'Custom'} keyframe at ${round(e.t * 100, 1)}%">◆ ${escapeAttr(label)} ${round(e.t * 100, 1)}%${mark}</button>`;
      });
      h += `</div>`;
      h += `<div class="row"><button type="button" class="btn primary mini-btn" id="anim-add-key">+ Add key at time</button><button type="button" class="btn mini-btn" id="anim-del-key"${state.keyIndex >= 0 ? '' : ' disabled'}>${selectedIsStock ? 'Reset this stock key' : 'Delete selected key'}</button><button type="button" class="btn mini-btn danger" id="anim-clear-clip">${stockCount ? 'Reset clip to stock' : 'Clear clip keys'}</button></div>`;
      let st;
      if (state.keyIndex >= 0 && keys[state.keyIndex] && selectedEntry) {
        st = selectedEntry.stock
          ? `Editing built-in “${selectedEntry.label}” keyframe at ${round(selectedEntry.t * 100, 1)}% — the sliders below show its resulting pose. Changes are layered over the original animation; untouched stock keys stay intact. The preview is parked at this key's time.`
          : `Editing custom keyframe at ${round(selectedEntry.t * 100, 1)}% — the sliders below show its resulting pose. The preview is parked at this key's time.`;
      } else if (timeline.length) {
        st = stockCount
          ? `Showing ${stockCount} built-in keyframe${stockCount === 1 ? '' : 's'} for this clip${customCount ? ` plus ${customCount} custom key${customCount === 1 ? '' : 's'}` : ''}. Click a ◆ chip to edit that key's pose; with no chip selected the game animation plays underneath your authored offsets.`
          : `Playing this clip with ${customCount} custom keyframe${customCount === 1 ? '' : 's'}. Click a ◆ chip to edit that key's pose; with no chip selected the clip plays as authored.`;
      } else st = `Playing the clip as authored. Add a key at the current time to start authoring this item's animation.`;
      h += `<div id="anim-status">${st}</div>`;
      if (state.keyIndex >= 0 && keys[state.keyIndex] && current && current.__keyMode) {
        const pose = current.keyPose || current.keyOffset || { p: [0, 0, 0], r: [0, 0, 0], s: [1, 1, 1] };
        h += `<div class="key-offset">`;
        h += `<div class="field-label">KEY POSITION <small>camera-local metres · resulting pose</small></div><div class="vec-grid">${vecHtml(pose.p, 'key-p', 0.001, 3, -1.5, 1.5)}</div>`;
        h += `<div class="field-label">KEY ROTATION <small>degrees · Euler XYZ · resulting pose</small></div><div class="vec-grid">${vecHtml(pose.r.map(rad2deg), 'key-r', 0.1, 2, -180, 180)}</div>`;
        h += `<div class="field-label">KEY SCALE <small>model scale · resulting pose</small></div><div class="vec-grid">${vecHtml(pose.s, 'key-s', 0.01, 2, 0.05, 4)}</div>`;
        h += `<div class="subnote">These sliders show the full pose at this key, including any built-in animation. Edits are interpolated as offsets over the clip's own motion; untouched built-in keys stay exactly as shipped.</div>`;
        h += `<div class="row" style="margin-top:7px"><button type="button" class="btn mini-btn" id="anim-zero-key">${selectedIsStock ? 'Reset this key to its built-in pose' : 'Reset key to rest pose'}</button></div>`;
        h += `</div>`;
      }
    }
    h += `<div class="subnote">Keyframes only move the held item: position, rotation, scale and movable model parts. Built-in tool swings and bow draw/release appear as stock keys; every item and clip can also take custom keys. Data is stored per item and per clip.</div>`;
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
      const t = Number(chip.dataset.keyT);
      if (!Number.isFinite(t)) return;
      if (chip.classList.contains('stock')) tuner.animSeedStock(state.id, state.clip);
      const nowTimeline = tuner.animTimeline(state.id, state.clip) || [];
      const entry = nowTimeline.find((e) => Math.abs(e.t - t) < 1e-4);
      let idx = entry ? entry.index : Number(chip.dataset.keyIndex);
      if (!(idx >= 0)) idx = tuner.animSetKey(state.id, state.clip, t, null);
      if (!(idx >= 0)) return;
      stopPlayback(); state.keyIndex = idx; state.time = t; state.partKey = '';
      queueRender(false, true);
    });
    el.querySelector('#anim-add-key').addEventListener('click', () => {
      if (!state.clip) return;
      stopPlayback();
      const initialTimeline = tuner.animTimeline(state.id, state.clip) || [];
      const hadStock = initialTimeline.some((e) => e.stock);
      if (hadStock) tuner.animSeedStock(state.id, state.clip);
      const nowTimeline = tuner.animTimeline(state.id, state.clip) || [];
      const existing = nowTimeline.find((e) => Math.abs(e.t - state.time) < 1e-4);
      if (existing) {
        let idx = existing.index;
        if (!(idx >= 0)) idx = tuner.animSetKey(state.id, state.clip, existing.t, null);
        if (!(idx >= 0)) { toast('Could not select this keyframe.', true); return; }
        state.keyIndex = idx; state.time = existing.t; state.partKey = '';
        queueRender(false, true);
        toast(existing.stock ? `Selected the built-in “${existing.label}” keyframe for editing.` : 'A keyframe already exists here — selected it for editing.');
        return;
      }
      const idx = tuner.animSetKey(state.id, state.clip, state.time, null);
      if (idx < 0) { toast('Could not add a keyframe here.', true); return; }
      state.keyIndex = idx; state.partKey = ''; refreshCurrent(); queueRender(false, true);
      toast(hadStock ? 'Custom keyframe added at the current clip pose — adjust its values below.' : 'Keyframe added — adjust its position, rotation, scale or movable parts below.');
    });
    el.querySelector('#anim-del-key').addEventListener('click', () => {
      if (state.keyIndex < 0) return;
      stopPlayback();
      const key = keys[state.keyIndex];
      const wasStock = !!(key && tuner.animStockKeyframes(state.id, state.clip).some((k) => Math.abs(k.t - key.t) < 1e-4));
      if (tuner.animDeleteKey(state.id, state.clip, state.keyIndex)) {
        state.keyIndex = -1; state.partKey = ''; animKey = null; queueRender(false, true);
        toast(wasStock ? 'Built-in key restored to its original pose.' : 'Keyframe deleted.');
      }
    });
    el.querySelector('#anim-clear-clip').addEventListener('click', () => {
      const hadStock = tuner.animStockKeyframes(state.id, state.clip).length > 0;
      stopPlayback(); tuner.animClearClip(state.id, state.clip); state.keyIndex = -1; state.partKey = ''; animKey = null; queueRender(false, true);
      toast(hadStock ? 'All edits removed — built-in keyframes restored.' : 'Cleared all keyframes for this clip.');
    });
    const zeroBtn = el.querySelector('#anim-zero-key');
    if (zeroBtn) zeroBtn.addEventListener('click', () => {
      if (!isKeyMode()) return;
      stopPlayback();
      const liveOff = (tuner.animList(state.id)[state.clip][state.keyIndex].pose || {}).viewOffset || {};
      const resetOff = { p: [0, 0, 0], r: [0, 0, 0] };
      if (Array.isArray(liveOff.s)) resetOff.s = [0, 0, 0];
      tuner.animPatchKey(state.id, state.clip, state.keyIndex, { viewOffset: resetOff });
      queueRender(false, true);
      toast(selectedIsStock ? 'Key reset to its built-in pose.' : 'Key offsets reset — this key now uses the resting pose.');
    });
    wireVec(el, 'key-p', (v) => applyKeyPosePatch({ p: v }));
    wireVec(el, 'key-r', (v) => applyKeyPosePatch({ r: v.map(deg2rad) }));
    wireVec(el, 'key-s', (v) => applyKeyPosePatch({ s: v }));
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
        h += `<div class="subnote">Bowstring nock: this position is an offset from the rest chord in bow-local units. Built-in draw keys already show their pull here; edit the values to reshape both string halves and set the bow's string nock. Keyframe it across <code>bow_draw</code> / <code>bow_release</code>.</div>`;
      } else {
        h += `<div class="field-label">PART ROTATION OFFSET <small>degrees · Euler XYZ · model-local axes</small></div><div class="vec-grid">${vecHtml((pose.r || [0, 0, 0]).map(rad2deg), 'part-r', 0.5, 1, -180, 180)}</div>`;
        h += `<div class="subnote">All nodes matching this prefix move as one rigid part around their shared pivot. Pick a longer prefix to isolate one piece. If two active part tracks share nodes, the later-listed prefix wins.</div>`;
      }
      h += `<div class="row" style="margin-top:7px"><button type="button" class="btn mini-btn danger" id="part-remove">Remove override from this keyframe</button></div>`;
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
      state.partKey = ''; queueRender(false, true); toast('Part override removed from this keyframe.');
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
    if (s.__keyMode) h += `<div class="subnote" style="color:#d7bd7d">A keyframe is selected above. These sliders always edit the item's resting default; the selected key's resulting pose is in the Keyframe Editor.</div>`;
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
