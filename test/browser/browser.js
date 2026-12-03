// Use headless Chromium for browser tests, via the DevTools protocol using
// Node's own fetch and WebSocket, so the project still has no dependencies.

import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStaticServer } from '../../tools/serve.js';

const SITE = fileURLToPath(new URL('../../site', import.meta.url));

const SCREEN = { width: 412, height: 915 };

const DRAG_STEPS = 8;

export const square = (row, col) => `#board .square[data-row="${row}"][data-col="${col}"]`;
export const slot = (number) => `#rack .slot[data-slot="${number}"]`;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

// Call `check` until it returns something truthy, and return that.  A check
// that throws counts as not ready yet.  Give up after `ms`.
async function waitFor(check, what, ms = 10000) {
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

  // Run JavaScript in the page & return its value.
  async evaluate(expression) {
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }

  // Load the page, then wait for a new game to be dealt.
  async load() {
    await this.send('Page.navigate', { url: `${this.#origin}/` });
    await waitFor(() => this.evaluate(`document.querySelectorAll('#rack .tile').length === 12`), 'a new game');
  }

  // Return the center of an element.
  async center(selector) {
    const point = await this.evaluate(`(() => {
      const box = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
      return box && { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    })()`);
    if (!point) throw new Error(`Nothing matches ${selector}`);
    return point;
  }

  // Return the letter on the tile in a square or slot (null if there is none).
  letterIn(selector) {
    return this.evaluate(`document.querySelector(${JSON.stringify(selector)})?.querySelector('.tile')?.textContent ?? null`);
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

  async click(selector) {
    await this.#useTouch(false);
    const { x, y } = await this.center(selector);
    const press = { x, y, button: 'left', clickCount: 1 };
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', buttons: 1, ...press });
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', buttons: 0, ...press });
  }

  // Drag from one element to another, or to a point.
  async drag(from, to) {
    await this.#useTouch(false);
    const [start, end] = await this.#ends(from, to);
    const move = (point, buttons) => this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', button: 'left', buttons, ...point });
    await move(start, 0);
    await this.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, clickCount: 1, ...start });
    for (const point of steps(start, end)) await move(point, 1);
    await this.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', buttons: 0, clickCount: 1, ...end });
  }

  async touchDrag(from, to) {
    await this.#useTouch(true);
    const [start, end] = await this.#ends(from, to);
    await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
    for (const point of steps(start, end)) {
      await this.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] });
    }
    await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }

  async #ends(from, to) {
    return [await this.center(from), typeof to === 'string' ? await this.center(to) : to];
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
    await rm(profile, { recursive: true, force: true });
  };
  return page;
}
