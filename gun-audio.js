// Dust firearm audio. The two owner-supplied WAV files are decoded once and
// played through WebAudio with a small random playback-rate variation per shot.
// Remote shooters go through a distance-dependent gain and low-pass filter;
// close-range shots (through 100 m) deliberately bypass the muffle stage.

export const GUN_AUDIO_CONFIG = Object.freeze({
  urls: Object.freeze({ rifle: './rifle.wav', uzi: './uzi.wav' }),
  localGain: 0.62,
  remoteNearGain: 0.68,
  pitchJitter: 0.055,       // ±5.5% around 1.0 = roughly ±0.93 semitone
  minPitchStep: 0.006,      // adjacent shots can never have the same pitch
  fullDistanceMeters: 100,  // the low-pass muffle starts only beyond this
  audibleDistanceMeters: 420,
  remoteGainFullUntilMeters: 8,
  remoteGainFalloffScaleMeters: 70,
  nearCutoffHz: 20000,      // effectively open for 48 kHz audio
  farCutoffHzRatio: 0.02,   // 400 Hz at the outer audible limit
  gainFalloffPower: 1.45,   // extra fade as the muffling filter closes
});

// Pure distance curve, exported both as a method and for deterministic tests.
export function gunAudioMixForDistance(distance, config = GUN_AUDIO_CONFIG) {
  const d = Math.max(0, Number.isFinite(Number(distance)) ? Number(distance) : 0);
  const full = config.fullDistanceMeters;
  const audible = config.audibleDistanceMeters;
  // Distance makes a remote shot quieter everywhere beyond arm's reach. The
  // low-pass muffle is deliberately separate and starts only after `full`.
  const distanceGain = 1 / (1 + Math.max(0, d - config.remoteGainFullUntilMeters) / config.remoteGainFalloffScaleMeters);
  if (d <= full) {
    return { distance: d, gain: config.remoteNearGain * distanceGain, cutoffHz: config.nearCutoffHz,
      attenuation: distanceGain, distanceGain, muffleAttenuation: 1, muffle: 0, filtered: false, audible: true };
  }
  const u = Math.max(0, Math.min(1, (d - full) / (audible - full)));
  const muffleAttenuation = Math.pow(1 - u, config.gainFalloffPower);
  const attenuation = distanceGain * muffleAttenuation;
  const cutoff = config.nearCutoffHz * Math.pow(config.farCutoffHzRatio, u);
  return { distance: d, gain: config.remoteNearGain * attenuation, cutoffHz: cutoff,
    attenuation, distanceGain, muffleAttenuation, muffle: 1 - cutoff / config.nearCutoffHz, filtered: cutoff < config.nearCutoffHz - 0.01,
    audible: d <= audible && attenuation > 0 };
}

export class GunAudioEngine {
  constructor(options = {}) {
    this.config = { ...GUN_AUDIO_CONFIG, ...(options.config || {}) };
    this.urls = { ...this.config.urls, ...(options.urls || {}) };
    this.ctx = null;
    this.buffers = {};
    this.unavailable = null;
    this.lastRate = 1;
    this._rngState = 0x51f15e5d;
    this._loadPromise = null;
    this._pending = [];
    this.stats = {
      attempts: 0, scheduled: 0, queued: 0, missed: 0, decodeErrors: [],
      events: [], pitchRates: [], last: null,
      remoteScheduled: 0, localScheduled: 0, clippedScheduled: 0,
    };
  }

  _rand() {
    // Fixed LCG in the engine instance: deterministic during headless tests,
    // still an irregular sequence of slight up/down pitch changes in play.
    this._rngState = (Math.imul(this._rngState, 1664525) + 1013904223) >>> 0;
    return this._rngState / 4294967296;
  }

  nextPitchRate() {
    const jitter = this.config.pitchJitter;
    let rate = 1 + (this._rand() * 2 - 1) * jitter;
    if (Math.abs(rate - this.lastRate) < this.config.minPitchStep) {
      const dir = rate >= this.lastRate ? 1 : -1;
      rate = this.lastRate + dir * this.config.minPitchStep;
      if (rate > 1 + jitter || rate < 1 - jitter) rate = this.lastRate - dir * this.config.minPitchStep;
    }
    rate = Math.max(1 - jitter, Math.min(1 + jitter, rate));
    this.lastRate = +rate.toFixed(6);
    return this.lastRate;
  }

  ensureContext() {
    if (this.ctx) return this.ctx;
    if (this.unavailable) return null;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) { this.unavailable = 'WebAudio unavailable'; return null; }
      this.ctx = new AC();
      return this.ctx;
    } catch (e) {
      this.unavailable = String(e && e.message || e);
      return null;
    }
  }

  unlock() {
    const ctx = this.ensureContext();
    if (!ctx) return false;
    if (ctx.state === 'suspended') {
      try { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* optional */ }
    }
    return true;
  }

  preload() {
    if (this._loadPromise) return this._loadPromise;
    this._loadPromise = (async () => {
      const ctx = this.ensureContext();
      if (!ctx) return this;
      await Promise.all(Object.entries(this.urls).map(async ([id, url]) => {
        try {
          const response = await fetch(url, { cache: 'no-store' });
          if (!response.ok) throw new Error('HTTP ' + response.status + ' loading ' + url);
          const bytes = await response.arrayBuffer();
          const decoded = await new Promise((resolve, reject) => {
            try {
              const p = ctx.decodeAudioData(bytes, resolve, reject);
              if (p && p.catch) p.catch(reject);
            } catch (e) { reject(e); }
          });
          this.buffers[id] = decoded;
        } catch (e) { this.stats.decodeErrors.push(id + ': ' + String(e && e.message || e)); }
      }));
      const waiting = this._pending.splice(0);
      for (const request of waiting) this._schedule(request.weapon, request.info, request.options);
      return this;
    })();
    return this._loadPromise;
  }

  get ready() { return this._loadPromise || this.preload(); }

  // Play one local or remote shot. Returns the metadata actually sent to the
  // audio graph; the event log also keeps the most recent 240 shots.
  playShot(weapon, options = {}) {
    const id = weapon === 'uzi' ? 'uzi' : weapon === 'rifle' ? 'rifle' : null;
    if (!id) return null;
    const remote = !!options.remote;
    const info = {
      weapon: id, kind: remote ? 'remote' : 'local', sourceId: options.sourceId == null ? null : String(options.sourceId),
      shotId: options.shotId == null ? null : options.shotId, distance: remote ? Math.max(0, Number(options.distance) || 0) : 0,
      rate: this.nextPitchRate(), at: +performance.now().toFixed(2), scheduled: false, queued: false,
    };
    if (remote) Object.assign(info, gunAudioMixForDistance(info.distance, this.config));
    else Object.assign(info, { gain: this.config.localGain, cutoffHz: this.config.nearCutoffHz, filtered: false, attenuation: 1, muffle: 0, audible: true });
    this.stats.attempts++;
    if (!this.buffers[id]) {
      if (this.stats.decodeErrors.length || this.unavailable) { this.stats.missed++; this._record(info); return info; }
      info.queued = true; this.stats.queued++;
      if (!this._loadPromise) this.preload();
      const ctx = this.ensureContext();
      if (ctx && ctx.state === 'suspended') { try { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* optional */ } }
      this._pending.push({ weapon: id, info, options });
      this._record(info);
      return info;
    }
    this._schedule(id, info, options);
    return info;
  }

  _record(info) {
    this.stats.events.push(info);
    if (this.stats.events.length > 240) this.stats.events.splice(0, this.stats.events.length - 240);
    if (info.kind === 'local') this.stats.pitchRates.push(info.rate);
    if (this.stats.pitchRates.length > 240) this.stats.pitchRates.splice(0, this.stats.pitchRates.length - 240);
    this.stats.last = info;
  }

  _schedule(weapon, info, options = {}) {
    const ctx = this.ctx, buffer = this.buffers[weapon];
    if (!ctx || !buffer) { this.stats.missed++; return; }
    const wasQueued = !!info.queued;
    if (wasQueued) info.queued = false;
    if (!(info.gain > 0) || !info.audible) { info.scheduled = false; if (!wasQueued) this._record(info); return; }
    if (ctx.state === 'suspended') { try { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* optional */ } }
    try {
      const now = ctx.currentTime;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.setValueAtTime(info.rate, now);
      const amp = ctx.createGain();
      amp.gain.setValueAtTime(info.gain, now);
      source.connect(amp);
      let filter = null;
      if (info.kind === 'remote' && info.filtered) {
        filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(info.cutoffHz, now);
        filter.Q.setValueAtTime(0.7071, now);
        amp.connect(filter);
        filter.connect(ctx.destination);
      } else {
        amp.connect(ctx.destination);
      }
      source.start(now);
      info.scheduled = true; info.scheduledAt = +now.toFixed(4);
      info.bufferDuration = +buffer.duration.toFixed(4); info.bufferChannels = buffer.numberOfChannels;
      info.bufferSampleRate = buffer.sampleRate;
      info.nodeGraph = { type: info.kind, gain: info.gain, playbackRate: info.rate,
        filter: filter ? { type: 'lowpass', frequencyHz: info.cutoffHz, Q: 0.7071 } : null };
      this.stats.scheduled++;
      if (info.kind === 'remote') this.stats.remoteScheduled++; else this.stats.localScheduled++;
      if (info.gain >= 1) this.stats.clippedScheduled++;
      this._lastSource = source; this._lastGain = amp; this._lastFilter = filter;
      source.onended = () => { try { source.disconnect(); amp.disconnect(); if (filter) filter.disconnect(); } catch (e) { /* ignore */ } };
    } catch (e) { info.scheduleError = String(e && e.message || e); this.stats.missed++; }
    if (!wasQueued) this._record(info);
  }

  snapshot() {
    return {
      config: { ...this.config }, urls: { ...this.urls },
      context: this.ctx ? { state: this.ctx.state, sampleRate: this.ctx.sampleRate } : null,
      loaded: Object.fromEntries(Object.entries(this.buffers).map(([k, b]) => [k, { duration: b.duration, channels: b.numberOfChannels, sampleRate: b.sampleRate }])),
      unavailable: this.unavailable, pending: this._pending.length,
      stats: { ...this.stats, events: this.stats.events.map((e) => ({ ...e })),
        nodeGraph: this.stats.last && this.stats.last.nodeGraph ? { ...this.stats.last.nodeGraph } : null },
    };
  }
}
