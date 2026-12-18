// Browser-side WebSocket transport for Dust. Game-state reconciliation lives in
// main.js; this module only owns connection lifecycle, reconnection and JSON
// messages.

// Persistent player identity. The server owns opaque tokens and sends one back
// in `welcome.you.token`; the browser remembers it so reloading the page or
// reconnecting after a server restart resumes the same saved character.
// sessionStorage keeps a second tab from hijacking the first tab's character
// (the server issues that tab its own token); localStorage makes the identity
// survive a closed tab. An explicit ?player=<token> URL override is never
// written to storage so probe/operator identities stay deterministic.
const PLAYER_TOKEN_KEY = 'dust.playerToken';
const PLAYER_TOKEN_SESSION_KEY = 'dust.playerToken.session';
const PLAYER_TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
function validPlayerToken(value) {
  return typeof value === 'string' && PLAYER_TOKEN_PATTERN.test(value) ? value : '';
}
function readStoredToken(storageName, key) {
  try { return validPlayerToken(window[storageName].getItem(key) || ''); } catch (e) { return ''; }
}
function writeStoredToken(storageName, key, value) {
  try { window[storageName].setItem(key, value); } catch (e) { /* storage can be disabled */ }
}

export class MultiplayerClient {
  constructor(handlers = {}) {
    this.handlers = handlers;
    this.ws = null;
    this.status = 'offline';
    this.room = 'main';
    this.name = '';
    this.playerToken = '';
    this.explicitToken = '';
    this.retryTimer = null;
    this.retryDelay = 1200;
    this.shouldRun = false;
    this.welcomed = false;
    this.lastError = '';
  }

  get connected() { return !!(this.ws && this.ws.readyState === WebSocket.OPEN); }
  get online() { return this.connected && this.welcomed; }

  configureFromLocation() {
    let params;
    try { params = new URLSearchParams(window.location.search); } catch (e) { params = new URLSearchParams(); }
    this.room = (params.get('room') || 'main').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 'main';
    this.name = (params.get('name') || '').slice(0, 18);
    this.explicitToken = validPlayerToken(params.get('player') || '');
    this.playerToken = this.explicitToken ||
      readStoredToken('sessionStorage', PLAYER_TOKEN_SESSION_KEY) ||
      readStoredToken('localStorage', PLAYER_TOKEN_KEY);
  }

  start() {
    this.shouldRun = true;
    this.configureFromLocation();
    this.open();
  }

  open() {
    if (!this.shouldRun || this.ws) return;
    if (typeof WebSocket === 'undefined') { this.setStatus('offline', 'WebSockets unavailable'); return; }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    if (!window.location.host) { this.setStatus('offline', 'Open the game through the Dust server'); return; }
    const query = new URLSearchParams({ room: this.room });
    if (this.name) query.set('name', this.name);
    if (validPlayerToken(this.playerToken)) query.set('player', this.playerToken);
    const url = `${proto}//${window.location.host}/ws?${query.toString()}`;
    let ws;
    try { ws = new WebSocket(url); }
    catch (e) { this.lastError = e.message; this.scheduleRetry(); return; }
    this.ws = ws;
    this.welcomed = false;
    this.setStatus('connecting', 'Connecting…');
    ws.addEventListener('open', () => {
      if (this.ws !== ws) return;
      this.retryDelay = 1200;
      this.setStatus('connected', 'Joining the shared world…');
      if (this.handlers.onOpen) this.handlers.onOpen();
    });
    ws.addEventListener('message', (ev) => {
      if (this.ws !== ws) return;
      let msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'welcome') {
        // The server is authoritative about which token this connection owns
        // (it may issue a fresh one when a requested token is already online).
        const issued = msg.you && validPlayerToken(msg.you.token);
        if (issued) {
          this.playerToken = issued;
          if (!this.explicitToken) {
            writeStoredToken('sessionStorage', PLAYER_TOKEN_SESSION_KEY, issued);
            if (!readStoredToken('localStorage', PLAYER_TOKEN_KEY)) writeStoredToken('localStorage', PLAYER_TOKEN_KEY, issued);
          }
        }
        this.welcomed = true;
        this.setStatus('online', 'Online');
      }
      if (this.handlers.onMessage) this.handlers.onMessage(msg);
    });
    ws.addEventListener('close', () => {
      if (this.ws !== ws) return;
      this.ws = null; this.welcomed = false;
      if (this.handlers.onDisconnect) this.handlers.onDisconnect();
      if (this.shouldRun) this.scheduleRetry();
      else this.setStatus('offline', 'Offline');
    });
    ws.addEventListener('error', () => {
      if (this.ws === ws) this.lastError = 'Connection failed';
    });
  }

  scheduleRetry() {
    if (this.retryTimer || !this.shouldRun) return;
    this.setStatus('offline', 'Offline · solo');
    const delay = this.retryDelay;
    this.retryDelay = Math.min(8000, Math.round(this.retryDelay * 1.5));
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.open();
    }, delay);
  }

  setStatus(status, label) {
    this.status = status;
    if (this.handlers.onStatus) this.handlers.onStatus(status, label);
  }

  send(obj) {
    if (!this.connected) return false;
    try { this.ws.send(JSON.stringify(obj)); return true; }
    catch (e) { return false; }
  }

  op(op, payload = {}) {
    return this.send({ t: 'op', op, ...payload });
  }

  stop() {
    this.shouldRun = false;
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    if (this.ws) {
      const ws = this.ws;
      this.ws = null;
      try { ws.close(); } catch (e) { /* ignore */ }
    }
    this.welcomed = false;
  }
}
