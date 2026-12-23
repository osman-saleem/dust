// Task 18 regression probe: real multi-client room text chat.
// T opens and focuses the composer (no typed "t", releases pointer lock), Enter
// sends and closes with hidden-cursor camera control restored, Tab closes/
// discards and also restores camera control. Messages reach every client in
// the room (including late joiners via welcome history), never inject HTML,
// and closing works even when the browser rejects pointer lock (soft-lock
// fallback keeps mouse look immediate).
// Run: SHOT=1 node dbg/task18_text_chat.js   (expects http://localhost:8021)
const path = require('path');
const puppeteer = require('./virtual_input');
const { grantLegacyKit } = require('./probe_kit');

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const BASE = process.env.BASE_URL || 'http://localhost:8021';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: EDGE, headless: 'shell',
    args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage'],
  });
  const room = 'chat_' + Date.now();
  const checks = [];
  const check = (name, ok, detail) => {
    checks.push({ name, ok: !!ok });
    console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail !== undefined ? ' | ' + (() => { try { return JSON.stringify(detail).slice(0, 1500); } catch (e) { return String(detail); } })() : ''));
  };
  const allErrs = [];
  async function mk(name) {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 720 });
    const errs = [];
    page.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
    page.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
    await page.goto(`${BASE}/index.html?room=${room}&name=${name}`, { waitUntil: 'domcontentloaded', timeout: 180000 });
    await page.waitForFunction('window.__island && window.__island.multiplayer && window.__island.chat', { timeout: 60000 });
    await page.waitForFunction('window.__island.multiplayer.online === true', { timeout: 15000 });
    await sleep(450);
    // Base-game handoff: restore the historical 20-stack starter kit (axe held,
    // furnace stack above) as an explicit fixture for the chat probe.
    await grantLegacyKit(page);
    const p = { page, errs, name };
    allErrs.push(errs);
    return p;
  }
  const front = async (p, ms = 280) => {
    await p.page.bringToFront();
    await p.page.waitForFunction(() => document.visibilityState === 'visible', { timeout: 1800 }).catch(() => {});
    await sleep(ms);
  };
  const state = (p) => p.page.evaluate(() => {
    const isl = window.__island, cs = (id) => getComputedStyle(document.getElementById(id)), inp = document.getElementById('chat-input');
    return {
      id: isl.multiplayer.id, online: isl.multiplayer.online, color: isl.multiplayer.color,
      chatOpen: isl.chat.open, mpChatOpen: isl.multiplayer.chat.open, messages: isl.chat.messages.map((m) => ({ ...m })),
      messagesDom: [...document.querySelectorAll('#chat-log .chat-line')].map((el) => ({ cls: el.className, name: el.querySelector('.chat-name') ? el.querySelector('.chat-name').textContent : '', text: el.querySelector('.chat-text') ? el.querySelector('.chat-text').textContent : '', children: el.children.length, hasImg: !!el.querySelector('img'), html: el.innerHTML })),
      input: inp.value, inputFocused: document.activeElement === inp, active: document.activeElement ? (document.activeElement.id || document.activeElement.tagName) : '',
      chatClass: document.getElementById('chat').className, chatDisplay: cs('chat').display, logDisplay: cs('chat-log').display,
      formDisplay: cs('chat-form').display, keyhintDisplay: cs('chat-keyhint').display, logText: document.getElementById('chat-log').innerText,
      locked: document.pointerLockElement === isl.renderer.domElement, soft: document.body.classList.contains('soft-locked'), cursor: getComputedStyle(document.body).cursor,
      crosshair: cs('crosshair').display, overlay: cs('overlay').display, optionsOpen: isl.optionsOpen, invOpen: isl.inventory.open,
      furnaceOpen: isl.deploy.open, buildMode: isl.build.mode, selected: isl.inventory.selected, vm: isl.vm,
      keysDown: Object.keys(isl.keys).filter((k) => isl.keys[k]), yaw: isl.yaw, pitch: isl.camera.rotation.x,
      imgsInLog: document.querySelectorAll('#chat-log img, #chat-log script, #chat-log b').length,
    };
  });
  const waitMsg = (p, text) => p.page.waitForFunction((t) => window.__island.chat.messages.some((m) => m.text.includes(t)), { timeout: 5000 }, text);
  const ensureControl = async (p) => {
    await front(p);
    let s = await state(p);
    if (s.chatOpen) { await p.page.keyboard.press('Tab'); await sleep(550); s = await state(p); }
    if (s.optionsOpen) { await p.page.keyboard.press('Escape'); await sleep(650); s = await state(p); }
    if (!s.locked) { await p.page.mouse.click(640, 360); await sleep(700); }
    await sleep(150);
    return state(p);
  };
  const shot = async (p, name) => { if (process.env.SHOT) await p.page.screenshot({ path: path.join(__dirname, name) }); };

  const A = await mk('Alice');
  const B = await mk('Bob');
  const aReady = await ensureControl(A);
  const bReady = await ensureControl(B);
  let sa = aReady, sb = bReady;
  check('two browser clients connect to the same room and each starts in locked gameplay when brought to the front', sa.online && sb.online && sa.id !== sb.id && aReady.locked && bReady.locked && !sa.chatOpen && !sb.chatOpen, { a: sa.id, b: sb.id, aLocked: aReady.locked, bLocked: bReady.locked });
  check('chat UI is present in the DOM, closed, with a visible T hint and no messages yet', sa.chatOpen === false && sa.formDisplay === 'none' && sa.inputFocused === false && sa.messages.length === 0 && sa.chatClass.includes('visible') && sa.keyhintDisplay !== 'none', { chatClass: sa.chatClass, formDisplay: sa.formDisplay, keyhintDisplay: sa.keyhintDisplay });
  // ---------- A: T opens, typing works, Enter sends and closes to camera ----------
  await ensureControl(A);
  await A.page.keyboard.press('KeyT');
  await sleep(350);
  sa = await state(A);
  check('T opens the chat, focuses an empty input (no stray t), releases lock and hides the crosshair', sa.chatOpen && sa.mpChatOpen && sa.inputFocused && sa.active === 'chat-input' && sa.input === '' && !sa.locked && !sa.soft && sa.crosshair === 'none' && sa.chatDisplay !== 'none' && sa.formDisplay !== 'none' && sa.keyhintDisplay === 'none', { open: sa.chatOpen, active: sa.active, input: sa.input, locked: sa.locked, soft: sa.soft, crosshair: sa.crosshair, form: sa.formDisplay });
  check('chat is the only open GUI: options/inventory/furnace/build are closed and held keys are cleared', !sa.optionsOpen && !sa.invOpen && !sa.furnaceOpen && sa.buildMode === null && sa.keysDown.length === 0 && sa.cursor !== 'none', { options: sa.optionsOpen, inv: sa.invOpen, furnace: sa.furnaceOpen, build: sa.buildMode, keys: sa.keysDown, cursor: sa.cursor });
  await A.page.keyboard.type('Hello from Alice!');
  await sleep(180);
  sa = await state(A);
  check('ordinary typing enters literal chat text without triggering gameplay hotkeys', sa.input === 'Hello from Alice!' && sa.chatOpen && sa.inputFocused && sa.vm === 'axe' && sa.buildMode === null && !sa.invOpen && sa.locked === false, { input: sa.input, vm: sa.vm, build: sa.buildMode, inv: sa.invOpen });
  await shot(A, 'task18_chat_open.png');
  await A.page.keyboard.press('Enter');
  await sleep(750);
  sa = await state(A);
  check('Enter sends then immediately closes chat and restores hidden-cursor camera control (real pointer lock)', !sa.chatOpen && !sa.mpChatOpen && sa.formDisplay === 'none' && sa.input === '' && !sa.inputFocused && sa.locked && !sa.soft && sa.crosshair === 'block' && sa.cursor !== 'none' && !sa.invOpen && !sa.optionsOpen && sa.overlay === 'none', { open: sa.chatOpen, locked: sa.locked, soft: sa.soft, crosshair: sa.crosshair, inputFocused: sa.inputFocused, form: sa.formDisplay });
  check('sender sees their own message exactly once in both state and chat log', sa.messages.filter((m) => m.text === 'Hello from Alice!').length === 1 && sa.messages[0].name === 'Alice' && sa.messages[0].text === 'Hello from Alice!' && sa.messagesDom.length === 1 && sa.messagesDom[0].name === 'Alice' && sa.messagesDom[0].text === 'Hello from Alice!' && sa.messagesDom[0].cls.includes('own'), { messages: sa.messages, dom: sa.messagesDom });
  check('chat history stays visible in gameplay after closing and shows the T hint again', sa.chatDisplay !== 'none' && sa.logDisplay !== 'none' && sa.keyhintDisplay !== 'none' && sa.logText.includes('Alice') && sa.logText.includes('Hello from Alice!'), { chatDisplay: sa.chatDisplay, logDisplay: sa.logDisplay, keyhint: sa.keyhintDisplay, log: sa.logText });
  await waitMsg(B, 'Hello from Alice!');
  sb = await state(B);
  check('the other player receives the message live while their chat stays closed and gameplay stays locked', !sb.chatOpen && !sb.mpChatOpen && sb.inputFocused === false && sb.messages.some((m) => m.name === 'Alice' && m.text === 'Hello from Alice!') && sb.messagesDom.some((l) => l.name === 'Alice' && l.text === 'Hello from Alice!') && !sb.messagesDom.some((l) => l.cls.includes('own') && l.name === 'Alice') && sb.logText.includes('Hello from Alice!') && sb.chatDisplay !== 'none', { open: sb.chatOpen, messages: sb.messages, lines: sb.messagesDom, display: sb.chatDisplay });
  await shot(B, 'task18_chat_messages.png');
  check('incoming sender color and name travel with the message', sb.messages.find((m) => m.name === 'Alice').color === sa.color && sb.messages.find((m) => m.name === 'Alice').from === sa.id, { senderColor: sa.color, received: sb.messages[0] });

  // ---------- B: Tab closes/discards, returning to camera without opening inventory ----------
  sb = await ensureControl(B);
  await B.page.keyboard.press('KeyT');
  await sleep(300);
  sb = await state(B);
  check('second client T opens the same focused chat composer', sb.chatOpen && sb.inputFocused && sb.input === '' && !sb.locked, { open: sb.chatOpen, inputFocused: sb.inputFocused, locked: sb.locked });
  await B.page.keyboard.type('draft to discard');
  await sleep(120);
  await B.page.keyboard.press('Tab');
  await sleep(800);
  sb = await state(B);
  check('Tab closes chat, discards the draft, does not open inventory and restores locked camera control', !sb.chatOpen && !sb.mpChatOpen && sb.input === '' && !sb.inputFocused && sb.locked && !sb.soft && sb.crosshair === 'block' && !sb.invOpen && sb.active !== 'fov-slider' && sb.formDisplay === 'none', { open: sb.chatOpen, input: sb.input, locked: sb.locked, soft: sb.soft, invOpen: sb.invOpen, active: sb.active, crosshair: sb.crosshair });
  await sleep(350);
  sa = await state(A);
  check('a Tab-cancelled draft is never sent to other players', !sa.messages.some((m) => m.text.includes('draft to discard')) && !sb.messages.some((m) => m.text.includes('draft to discard')), { a: sa.messages.map((m) => m.text), b: sb.messages.map((m) => m.text) });

  // B sends the reply.
  await B.page.keyboard.press('KeyT'); await sleep(250);
  await B.page.keyboard.type('Hi Alice, chat works!'); await sleep(100);
  await B.page.keyboard.press('Enter');
  await sleep(800);
  sb = await state(B);
  check('second client Enter sends and closes back to locked hidden-cursor play', !sb.chatOpen && sb.locked && !sb.soft && sb.crosshair === 'block' && sb.input === '' && !sb.invOpen && sb.messages.filter((m) => m.text === 'Hi Alice, chat works!').length === 1 && sb.messagesDom.some((l) => l.name === 'Bob' && l.text === 'Hi Alice, chat works!' && l.cls.includes('own')), { open: sb.chatOpen, locked: sb.locked, messages: sb.messages, lines: sb.messagesDom.map((l) => ({ cls: l.cls, name: l.name, text: l.text })) });
  await waitMsg(A, 'Hi Alice, chat works!');
  sa = await state(A);
  check('Alice receives Bob\'s reply in order with Bob\'s display name and color', sa.messages.length === 2 && sa.messages[1].name === 'Bob' && sa.messages[1].text === 'Hi Alice, chat works!' && sa.messages[1].color === sb.color && sa.messagesDom.some((l) => l.name === 'Bob' && l.text === 'Hi Alice, chat works!' && !l.cls.includes('own')), { messages: sa.messages, lines: sa.messagesDom.map((l) => ({ cls: l.cls, name: l.name, text: l.text })) });

  // ---------- HTML / special characters stay plain text; everyone can chat ----------
  await ensureControl(A);
  await A.page.keyboard.press('KeyT'); await sleep(250);
  await A.page.keyboard.type('<img src=x onerror=alert(1)> hi & "quotes"'); await sleep(100);
  await A.page.keyboard.press('Enter'); await sleep(800);
  sa = await state(A); sb = await state(B);
  const special = sa.messages[sa.messages.length - 1];
  check('message text is rendered as plain text, not HTML: angle brackets stripped, no injected elements, quotes/ampersand preserved', special && !special.text.includes('<') && !special.text.includes('>') && special.text.includes('img src=x onerror=alert(1)') && special.text.includes('hi & "quotes"') && sa.imgsInLog === 0 && sa.messagesDom.every((l) => !l.hasImg && l.children === 2 && !l.html.includes('<img') && !l.html.includes('<script') && !l.html.includes('<b>')), { special, imgs: sa.imgsInLog, lastHtml: sa.messagesDom[sa.messagesDom.length - 1] });
  check('special-character message reaches Bob as text too', sb.messages.some((m) => m.name === 'Alice' && m.text === special.text) && sb.imgsInLog === 0, { text: sb.messages[sb.messages.length - 1] && sb.messages[sb.messages.length - 1].text, imgs: sb.imgsInLog });

  // ---------- Late joiner gets server chat history and can send ----------
  const C = await mk('Cara');
  let sc = await state(C);
  check('a late joiner receives the room chat history in its welcome snapshot', sc.messages.length === 3 && sc.messages[0].text === 'Hello from Alice!' && sc.messages[1].text === 'Hi Alice, chat works!' && sc.messages[2].text === special.text && sc.messagesDom.length === 3 && sc.messages[1].name === 'Bob', { messages: sc.messages, dom: sc.messagesDom.map((l) => ({ name: l.name, text: l.text })) });
  sc = await ensureControl(C);
  await C.page.keyboard.press('KeyT'); await sleep(250);
  await C.page.keyboard.type('Cara joined the chat'); await sleep(100);
  await C.page.keyboard.press('Enter'); await sleep(850);
  sc = await state(C);
  check('late joiner can send too and is returned to locked camera control', !sc.chatOpen && sc.locked && !sc.soft && sc.crosshair === 'block' && sc.messages.filter((m) => m.name === 'Cara' && m.text === 'Cara joined the chat').length === 1, { open: sc.chatOpen, locked: sc.locked, messages: sc.messages.map((m) => ({ name: m.name, text: m.text })) });
  await Promise.all([waitMsg(A, 'Cara joined the chat'), waitMsg(B, 'Cara joined the chat')]);
  sa = await state(A); sb = await state(B);
  check('the late joiner\'s message reaches both earlier players live', sa.messages.some((m) => m.name === 'Cara' && m.text === 'Cara joined the chat') && sb.messages.some((m) => m.name === 'Cara' && m.text === 'Cara joined the chat'), { aLast: sa.messages[sa.messages.length - 1], bLast: sb.messages[sb.messages.length - 1] });

  // ---------- Closing still returns camera control if native pointer lock is rejected ----------
  await ensureControl(A);
  await A.page.keyboard.press('KeyT'); await sleep(250);
  await A.page.evaluate(() => {
    const canvas = window.__island.renderer.domElement;
    window.__origRPLChat = canvas.requestPointerLock;
    canvas.requestPointerLock = function () { return Promise.reject(new DOMException('simulated rejected lock', 'NotAllowedError')); };
  });
  await A.page.keyboard.type('sent with soft-lock fallback'); await sleep(100);
  await A.page.keyboard.press('Enter'); await sleep(750);
  sa = await state(A);
  check('Enter close after rejected pointer lock still hides the cursor and enters immediate camera-control grace', !sa.chatOpen && !sa.locked && sa.soft && sa.cursor === 'none' && sa.crosshair === 'block' && sa.formDisplay === 'none' && !sa.optionsOpen && !sa.invOpen, { open: sa.chatOpen, locked: sa.locked, soft: sa.soft, cursor: sa.cursor, crosshair: sa.crosshair });
  await waitMsg(B, 'sent with soft-lock fallback');
  check('the soft-lock-sent message still reaches Bob', (await state(B)).messages.some((m) => m.text === 'sent with soft-lock fallback' && m.name === 'Alice'));
  await A.page.mouse.move(640, 360); await sleep(100);
  await A.page.evaluate(() => { window.__island.setYaw(0); window.__island.setPitch(0); }); await sleep(100);
  const beforeLook = await state(A);
  await A.page.mouse.move(760, 410, { steps: 5 }); await sleep(300);
  const afterLook = await state(A);
  check('mouse movement after chat Enter with rejected lock turns the camera immediately without a click', !afterLook.chatOpen && !afterLook.locked && afterLook.soft && Math.abs(afterLook.yaw - beforeLook.yaw) > 0.15 && Math.abs(afterLook.pitch - beforeLook.pitch) > 0.05, { dyaw: +(afterLook.yaw - beforeLook.yaw).toFixed(3), dpitch: +(afterLook.pitch - beforeLook.pitch).toFixed(3), beforeLook: { yaw: beforeLook.yaw, pitch: beforeLook.pitch }, afterLook: { yaw: afterLook.yaw, pitch: afterLook.pitch } });
  await A.page.evaluate(() => { window.__island.renderer.domElement.requestPointerLock = window.__origRPLChat; });
  await A.page.keyboard.down('KeyW'); await sleep(150); await A.page.keyboard.up('KeyW'); await sleep(700);
  sa = await state(A);
  check('next normal gameplay key silently upgrades the chat soft-lock to real pointer lock with no menu', sa.locked && !sa.soft && !sa.chatOpen && !sa.optionsOpen && !sa.invOpen && sa.cursor !== 'none', { locked: sa.locked, soft: sa.soft, open: sa.chatOpen, options: sa.optionsOpen });

  // Tab path with rejected lock on Bob: also immediate hidden-cursor camera grace.
  await ensureControl(B);
  await B.page.keyboard.press('KeyT'); await sleep(250);
  await B.page.keyboard.type('draft again'); await sleep(100);
  await B.page.evaluate(() => {
    const canvas = window.__island.renderer.domElement;
    window.__origRPLChat = canvas.requestPointerLock;
    canvas.requestPointerLock = function () { return Promise.reject(new DOMException('simulated rejected lock', 'NotAllowedError')); };
  });
  await B.page.keyboard.press('Tab'); await sleep(700);
  sb = await state(B);
  check('Tab close after rejected pointer lock also leaves hidden-cursor camera-control grace, discards draft, no inventory', !sb.chatOpen && !sb.locked && sb.soft && sb.cursor === 'none' && sb.crosshair === 'block' && sb.input === '' && !sb.invOpen && sb.formDisplay === 'none' && !sb.messages.some((m) => m.text.includes('draft again')), { open: sb.chatOpen, locked: sb.locked, soft: sb.soft, cursor: sb.cursor, input: sb.input, inv: sb.invOpen });
  await B.page.evaluate(() => { window.__island.renderer.domElement.requestPointerLock = window.__origRPLChat; });
  await B.page.keyboard.down('KeyW'); await sleep(150); await B.page.keyboard.up('KeyW'); await sleep(700);
  sb = await state(B);
  check('Bob\'s next key restores real pointer lock after Tab-close soft grace', sb.locked && !sb.soft && !sb.chatOpen && sb.cursor !== 'none', { locked: sb.locked, soft: sb.soft, open: sb.chatOpen });

  // No page errors on any client, and no movement keys stayed latched anywhere.
  sa = await state(A); sb = await state(B); sc = await state(C);
  check('no movement keys remain latched after all chat interactions', [sa, sb, sc].every((x) => x.keysDown.length === 0), { a: sa.keysDown, b: sb.keysDown, c: sc.keysDown });
  check('no console or page errors on any browser client', allErrs.every((e) => e.length === 0), allErrs.map((e) => e.slice(0, 3)));
  const failures = checks.filter((c) => !c.ok).length;
  console.log((failures === 0 ? 'ALL PASS ' : failures + ' FAILURES ') + (checks.length - failures) + '/' + checks.length);
  await browser.close();
  process.exit(failures === 0 ? 0 : 1);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
