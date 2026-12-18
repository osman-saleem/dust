// Isolated test input for every Dust browser probe.
//
// Puppeteer's normal page.mouse drives Chromium's native input pipeline. Even
// headless-shell can then take a native pointer lock and interfere with the
// real desktop pointer. This wrapper keeps the same page.mouse API but delivers
// mouse events as ordinary DOM MouseEvents/PointerEvents inside the renderer.
// It also replaces native Pointer Lock with a small page-local emulation, so
// probes can still test lock/soft-lock behavior without the browser ever
// capturing the host cursor. No CDP mouse/keyboard input is used for pointing,
// clicking, dragging or wheel actions.
'use strict';
const realPuppeteer = require('puppeteer-core');

// This function is serialized by Puppeteer and executed in every new document
// before any game script. Keep it self-contained.
function installVirtualInput() {
  if (window.__cdpMouseIsolated) return;
  window.__cdpMouseIsolated = true;

  // ---- Page-local Pointer Lock emulation ---------------------------------
  // Native requestPointerLock is never called. The API shape (Promise from
  // request, async pointerlockchange, readonly pointerLockElement, exit also
  // firing the event) matches what the game listens for. Tests that replace
  // an instance's requestPointerLock with a rejecting stub still override this.
  let lockedElement = null;
  const announceLockChange = () => {
    setTimeout(() => document.dispatchEvent(new Event('pointerlockchange')), 0);
  };
  try {
    Object.defineProperty(Element.prototype, 'requestPointerLock', {
      configurable: true, writable: true,
      value: function requestPointerLock() {
        if (lockedElement !== this) {
          lockedElement = this;
          announceLockChange();
        }
        return Promise.resolve();
      },
    });
  } catch (e) { /* an instance stub can still be installed by the probe */ }
  try {
    Object.defineProperty(Document.prototype, 'pointerLockElement', {
      configurable: true,
      get() { return lockedElement; },
    });
  } catch (e) { /* fall back to the instance property below */ }
  try {
    Object.defineProperty(document, 'pointerLockElement', {
      configurable: true,
      get() { return lockedElement; },
    });
  } catch (e) { /* ignore */ }
  try {
    Object.defineProperty(Document.prototype, 'exitPointerLock', {
      configurable: true, writable: true,
      value: function exitPointerLock() {
        if (lockedElement === null) return;
        lockedElement = null;
        announceLockChange();
      },
    });
  } catch (e) { /* ignore */ }
  try { document.exitPointerLock = Document.prototype.exitPointerLock; } catch (e) { /* ignore */ }

  // ---- Pure DOM mouse/pointer events -------------------------------------
  const state = { x: 0, y: 0, buttons: 0, buttonState: 0, downTarget: null };
  const buttonBit = (button) => button === 0 ? 1 : button === 1 ? 4 : button === 2 ? 2 : 0;
  // With pointer lock active the browser routes every mouse event to the
  // locked element, even when the virtual delta carries the tracking position
  // beyond the viewport edge (exactly how native relative aim works). Without
  // lock, hit-test the visible DOM normally for menus, inventory and dragging.
  const targetAt = (x, y) => lockedElement || document.elementFromPoint(x, y) || document.documentElement;
  const fire = (type, target, init, pointer) => {
    let event;
    if (pointer) {
      const Ctor = window.PointerEvent || window.MouseEvent;
      event = new Ctor(type, Object.assign({ pointerId: 1, pointerType: 'mouse', isPrimary: true, width: 1, height: 1, pressure: state.buttons ? 0.5 : 0 }, init));
    } else {
      event = new MouseEvent(type, init);
    }
    // MouseEventInit coerces movementX/movementY to integer long in Chromium.
    // Native locked mice report fractional device-pixel deltas, so expose the
    // exact virtual delta as own properties to keep relative aiming lossless.
    for (const key of ['movementX', 'movementY']) {
      if (init[key] !== undefined) {
        try { Object.defineProperty(event, key, { configurable: true, enumerable: true, value: init[key] }); } catch (e) { /* ignore */ }
      }
    }
    target.dispatchEvent(event);
    return event;
  };

  window.__virtualInput = {
    move(x, y, movementX, movementY, buttons, button) {
      const target = targetAt(x, y);
      state.x = x; state.y = y; state.buttons = buttons;
      const init = { bubbles: true, cancelable: true, composed: true, view: window,
        clientX: x, clientY: y, screenX: x, screenY: y, button: button == null ? -1 : button,
        buttons, movementX, movementY, detail: 0, relatedTarget: null };
      fire('pointermove', target, init, true);
      fire('mousemove', target, init, false);
      state.buttonState = buttons;
    },
    down(x, y, button, buttons, clickCount) {
      state.x = x; state.y = y; state.buttons = buttons; state.buttonState = buttons;
      const target = targetAt(x, y);
      state.downTarget = target;
      const init = { bubbles: true, cancelable: true, composed: true, view: window,
        clientX: x, clientY: y, screenX: x, screenY: y, button, buttons,
        movementX: 0, movementY: 0, detail: clickCount || 1, relatedTarget: null };
      fire('pointerdown', target, init, true);
      fire('mousedown', target, init, false);
    },
    up(x, y, button, buttons, clickCount) {
      state.x = x; state.y = y; state.buttons = buttons; state.buttonState = buttons;
      const target = targetAt(x, y);
      const init = { bubbles: true, cancelable: true, composed: true, view: window,
        clientX: x, clientY: y, screenX: x, screenY: y, button, buttons,
        movementX: 0, movementY: 0, detail: clickCount || 1, relatedTarget: null };
      fire('pointerup', target, init, true);
      const up = fire('mouseup', target, init, false);
      if (button === 0) {
        // Native click is synthesized only when down/up share a target chain.
        const d = state.downTarget;
        if (d && (d === target || d.contains(target) || target.contains(d))) {
          const clickInit = Object.assign({}, init, { buttons: 0, detail: clickCount || 1 });
          fire('click', d === target ? target : (target.contains(d) ? target : d), clickInit, false);
        }
      } else if (button === 2 && !up.defaultPrevented) {
        // The game listens for contextmenu only to suppress the native menu;
        // deliver the equivalent after a right-button release when not already
        // handled by an explicit preventDefault path.
        setTimeout(() => fire('contextmenu', target, Object.assign({}, init, { buttons: 0 }), false), 0);
      }
      state.downTarget = null;
    },
    wheel(x, y, deltaX, deltaY, deltaMode) {
      state.x = x; state.y = y;
      const target = targetAt(x, y);
      fire('wheel', target, { bubbles: true, cancelable: true, composed: true, view: window,
        clientX: x, clientY: y, screenX: x, screenY: y, button: 0, buttons: state.buttons,
        deltaX, deltaY, deltaZ: 0, deltaMode: deltaMode || 0 }, false);
    },
    reset() { state.x = 0; state.y = 0; state.buttons = 0; state.buttonState = 0; state.downTarget = null; },
    getState() { return { x: state.x, y: state.y, buttons: state.buttons }; },
  };
}

const BUTTON_BITS = { left: 1, right: 2, middle: 4, back: 8, forward: 16 };
class VirtualMouse {
  constructor(page) { this.page = page; this.x = 0; this.y = 0; this.buttons = 0; }
  async _eval(fn, ...args) { return this.page.evaluate(fn, ...args); }
  async move(x, y, options = {}) {
    x = Number(x); y = Number(y);
    const steps = Math.max(1, Number(options.steps) || 1);
    const sx = this.x, sy = this.y;
    // Native mouse deltas are integer CSS pixels. Round the cumulative travel
    // (not each tiny step independently) so a 3-step gesture still lands on
    // the nearest pixel to the requested endpoint without drift.
    let sentX = 0, sentY = 0;
    for (let i = 1; i <= steps; i++) {
      const nx = i === steps ? x : sx + (x - sx) * (i / steps);
      const ny = i === steps ? y : sy + (y - sy) * (i / steps);
      const wantX = Math.round(nx - sx), wantY = Math.round(ny - sy);
      const dx = wantX - sentX, dy = wantY - sentY;
      sentX = wantX; sentY = wantY;
      this.x = nx; this.y = ny;
      await this._eval((nx, ny, dx, dy, buttons) => window.__virtualInput.move(nx, ny, dx, dy, buttons, null), nx, ny, dx, dy, this.buttons);
    }
  }
  async down(options = {}) {
    const button = options.button || 'left';
    const bit = BUTTON_BITS[button] || 1;
    this.buttons |= bit;
    await this._eval((x, y, b, bits, cc) => window.__virtualInput.down(x, y, b, bits, cc), this.x, this.y, ({ left: 0, middle: 1, right: 2, back: 3, forward: 4 })[button] ?? 0, this.buttons, options.clickCount || 1);
  }
  async up(options = {}) {
    const button = options.button || 'left';
    const bit = BUTTON_BITS[button] || 1;
    this.buttons &= ~bit;
    await this._eval((x, y, b, bits, cc) => window.__virtualInput.up(x, y, b, bits, cc), this.x, this.y, ({ left: 0, middle: 1, right: 2, back: 3, forward: 4 })[button] ?? 0, this.buttons, options.clickCount || 1);
  }
  async click(x, y, options = {}) {
    await this.move(x, y, options);
    const count = options.clickCount || 1;
    for (let i = 1; i <= count; i++) {
      await this.down(Object.assign({}, options, { clickCount: i }));
      await this.up(Object.assign({}, options, { clickCount: i }));
    }
  }
  async wheel(options = {}) {
    const deltaX = Number(options.deltaX) || 0;
    const deltaY = Number(options.deltaY) || 0;
    await this._eval((x, y, dx, dy) => window.__virtualInput.wheel(x, y, dx, dy, 0), this.x, this.y, deltaX, deltaY);
  }
  async reset() {
    this.x = 0; this.y = 0; this.buttons = 0;
    if (this.page && !this.page.isClosed()) await this._eval(() => window.__virtualInput.reset());
  }
}

async function installOnPage(page) {
  await page.evaluateOnNewDocument(installVirtualInput);
  const mouse = new VirtualMouse(page);
  Object.defineProperty(page, 'mouse', { configurable: true, enumerable: true, value: mouse });
}

// Selector clicks also stay synthetic: find the element's centre in the page
// and feed it to VirtualMouse instead of Puppeteer's native Page.click path.
async function clickSelector(page, selector) {
  const point = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) throw new Error('clickSelector: no element for ' + sel);
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }, selector);
  await page.mouse.click(point.x, point.y);
}

const wrapped = Object.create(realPuppeteer);
wrapped.launch = async function launch(options = {}) {
  // Still keep Chromium off the desktop. Mouse events themselves never use
  // CDP Input; see VirtualMouse above.
  const browser = await realPuppeteer.launch(Object.assign({}, options, { headless: 'shell' }));
  const nativeNewPage = browser.newPage.bind(browser);
  browser.newPage = async function newPage(...args) {
    const page = await nativeNewPage(...args);
    await installOnPage(page);
    return page;
  };
  return browser;
};
module.exports = wrapped;
module.exports.installOnPage = installOnPage;
module.exports.installVirtualInput = installVirtualInput;
module.exports.clickSelector = clickSelector;
