// Use headless Chromium for browser tests, via the DevTools protocol using
// Node's own fetch and WebSocket, so the project still has no dependencies.

import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TILE_COUNT } from '../../site/js/rules.js';
import { createStaticServer } from '../../tools/serve.js';

const SITE = fileURLToPath(new URL('../../site', import.meta.url));

const SCREEN = { width: 412, height: 915 };

const DRAG_STEPS = 8;

export const square = (row, col) => `#board .square[data-row="${row}"][data-col="${col}"]`;
export const slot = (number) => `#rack .slot[data-slot="${number}"]`;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// Call `check` until it returns something truthy, and return that.  A check
// that throws counts as not ready yet.  Give up after `ms`.
export async function waitFor(check, what, ms = 10000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await Promise.resolve().then(check).catch(() => null);
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out waiting for ${what}`);
    await sleep(50);
  }
}

class Page {
  #socket;
  #origin;
  #nextId = 0;
  #pending = new Map();
  #touch = false;

  constructor(socket, origin) {
    this.#socket = socket;
    this.#origin = origin;
    socket.addEventListener('message', ({ data }) => {
      const { id, result, error } = JSON.parse(data);
      const call = this.#pending.get(id);
      if (!call) return;
      this.#pending.delete(id);
      if (error) call.reject(new Error(`${call.method}: ${error.message}`));
      else call.resolve(result);
    });
  }

  // Send a DevTools command & return its result.
  send(method, params = {}) {
    const id = ++this.#nextId;
    this.#socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.#pending.set(id, { method, resolve, reject }));
  }

  // Run JavaScript in the page & return its value (waiting for it if it's a
  // promise).
  async evaluate(expression) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }

  // Open the page, then wait until the new page has replaced the last one (but
  // don't wait for a game to be dealt).
  async open() {
    await this.evaluate('window.stale = true');
    await this.send('Page.navigate', { url: `${this.#origin}/` });
    await waitFor(() => this.evaluate(`!window.stale && document.readyState !== 'loading'`), 'the page to open');
  }

  // Open the page, then wait for a new game to be dealt.
  async load() {
    await this.open();
    await waitFor(() => this.evaluate(`document.querySelectorAll('#rack .tile').length === ${TILE_COUNT}`), 'a new game');
  }

  // Return an element's edges & size onscreen.  The board animates when
  // changing size/position, so wait for it to finish first.
  async box(selector) {
    await this.evaluate(`Promise.all(document.getAnimations()
      .filter((animation) => !(animation instanceof CSSAnimation || animation instanceof CSSTransition))
      .map((animation) => animation.finished))`);
    const box = await this.evaluate(`(() => {
      const box = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
      return box && { left: box.left, right: box.right, top: box.top, bottom: box.bottom, width: box.width, height: box.height };
    })()`);
    if (!box) throw new Error(`Nothing matches ${selector}`);
    return box;
  }

  // Return the center of an element.
  async center(selector) {
    const { left, top, width, height } = await this.box(selector);
    return { x: left + width / 2, y: top + height / 2 };
  }

  // Return the letter on the tile in a square or slot (null if there is none).
  letterIn(selector) {
    return this.evaluate(`document.querySelector(${JSON.stringify(selector)})?.querySelector('.tile')?.textContent ?? null`);
  }

  // Return the board's first row and column and its size, from its squares.
  async board() {
    return this.evaluate(`(() => {
      const squares = [...document.querySelectorAll('#board .square:not(.leaving)')];
      const rows = squares.map((square) => +square.dataset.row);
      const cols = squares.map((square) => +square.dataset.col);
      return {
        top: Math.min(...rows),
        left: Math.min(...cols),
        rows: new Set(rows).size,
        cols: new Set(cols).size,
      };
    })()`);
  }

  // How many tiles are on the board and in the rack?
  async count() {
    return this.evaluate(`({
      board: document.querySelectorAll('#board .tile').length,
      rack: document.querySelectorAll('#rack .tile').length,
    })`);
  }

  filledSlot() {
    return this.#findSlot(true);
  }

  emptySlot() {
    return this.#findSlot(false);
  }

  async #findSlot(filled) {
    const number = await this.evaluate(`[...document.querySelectorAll('#rack .slot')]
      .find((slot) => !!slot.querySelector('.tile') === ${filled})?.dataset.slot`);
    if (number === undefined) throw new Error(`No ${filled ? 'filled' : 'empty'} rack slot`);
    return slot(number);
  }

  // Click an element.  A `wobble` moves the mouse that many pixels while the
  // button is down, as a shaky hand would.
  async click(selector, wobble = { x: 0, y: 0 }) {
    await this.#useTouch(false);
    const press = await this.center(selector);
    const release = { x: press.x + wobble.x, y: press.y + wobble.y };
    await this.#mouse('mousePressed', press, 1);
    if (wobble.x || wobble.y) await this.#mouse('mouseMoved', release, 1);
    await this.#mouse('mouseReleased', release, 0);
  }

  // Tap an element with a finger.
  async tap(selector) {
    await this.#useTouch(true);
    await this.#finger('touchStart', [await this.center(selector)]);
    await this.#finger('touchEnd', []);
  }

  // Start dragging an element, and return `moveTo`, `release` and `cancel` for
  // the rest of the drag.  `moveTo` carries the element's center to another
  // element or a point.  Options:
  // - `touch`: drag with a finger instead of the mouse.  Only a finger drag can
  //   be cancelled.
  // - `grab`: where to hold the element, as fractions of its width and height.
  //   The middle is { x: 0.5, y: 0.5 }.
  async startDrag(from, { touch = false, grab = { x: 0.5, y: 0.5 } } = {}) {
    await this.#useTouch(touch);
    const box = await this.box(from);
    let at = { x: box.left + box.width * grab.x, y: box.top + box.height * grab.y };
    const offset = { x: at.x - (box.left + box.width / 2), y: at.y - (box.top + box.height / 2) };
    if (touch) {
      await this.#finger('touchStart', [at]);
    } else {
      await this.#mouse('mouseMoved', at, 0);
      await this.#mouse('mousePressed', at, 1);
    }
    return {
      moveTo: async (to) => {
        const center = typeof to === 'string' ? await this.center(to) : to;
        const end = { x: center.x + offset.x, y: center.y + offset.y };
        for (const point of steps(at, end)) {
          if (touch) await this.#finger('touchMove', [point]);
          else await this.#mouse('mouseMoved', point, 1);
        }
        at = end;
        await this.#nextFrame();
      },
      release: () => (touch ? this.#finger('touchEnd', []) : this.#mouse('mouseReleased', at, 0)),
      cancel: () => this.#finger('touchCancel', []),
    };
  }

  // Drag an element to another element or a point, with the options of
  // `startDrag`.
  async drag(from, to, options) {
    const drag = await this.startDrag(from, options);
    await drag.moveTo(to);
    await drag.release();
  }

  // Wait until the page has drawn a frame, since moves are handled in step
  // with the screen, after the DevTools command has already returned.
  #nextFrame() {
    return this.send('Runtime.evaluate', {
      expression: 'new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))',
      awaitPromise: true,
    });
  }

  #mouse(type, point, buttons) {
    return this.send('Input.dispatchMouseEvent', { type, button: 'left', buttons, clickCount: 1, ...point });
  }

  #finger(type, touchPoints) {
    return this.send('Input.dispatchTouchEvent', { type, touchPoints });
  }

  // Required by touch events.
  async #useTouch(on) {
    if (on === this.#touch) return;
    await this.send('Emulation.setTouchEmulationEnabled', { enabled: on, maxTouchPoints: 1 });
    this.#touch = on;
  }
}

// Find the points of a drag after its start, ending at `end`.
function steps(start, end) {
  return Array.from({ length: DRAG_STEPS }, (_, i) => {
    const part = (i + 1) / DRAG_STEPS;
    return { x: start.x + (end.x - start.x) * part, y: start.y + (end.y - start.y) * part };
  });
}

// Serve the site, start Chromium, and return a page that's ready to `load`.
// Call `close` on the page when finished.
export async function openBrowser() {
  const server = createStaticServer(SITE);
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const origin = `http://127.0.0.1:${server.address().port}`;

  // Port 0 lets Chromium pick a free port, which it writes to a file in its
  // profile.  This lets test files run at the same time.
  const profile = await mkdtemp(join(tmpdir(), 'chromium-'));
  const chromium = spawn('chromium-browser', [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    'about:blank',
  ], { stdio: 'ignore' });
  const exited = new Promise((done) => chromium.once('exit', done));

  const portFile = await waitFor(() => readFile(join(profile, 'DevToolsActivePort'), 'utf8'), 'Chromium to start');
  const port = portFile.split('\n')[0];
  const target = await waitFor(async () => {
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    return list.find((candidate) => candidate.type === 'page');
  }, 'a Chromium page');
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((done, fail) => {
    socket.addEventListener('open', done);
    socket.addEventListener('error', fail);
  });

  const page = new Page(socket, origin);
  await page.send('Emulation.setDeviceMetricsOverride', { ...SCREEN, deviceScaleFactor: 1, mobile: false });
  page.close = async () => {
    socket.close();
    chromium.kill();
    await exited;
    server.close();
    // Chromium's helper processes can still be writing to the profile for a
    // moment after it exits, so retry if the folder isn't empty yet.
    await rm(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  };
  return page;
}
