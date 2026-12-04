// The board grows & shrinks around the tiles, and sizes its squares so its
// longer side is as long as the page is wide.

import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { MARGIN, MIN_SIZE } from '../../site/js/game.js';
import { openBrowser, square, waitFor } from './browser.js';

let page;

before(async () => {
  page = await openBrowser();
});

beforeEach(() => page.load());

after(() => page.close());

// Drop rack tiles one after another along row 3 to the right, or down
// column 3, each on the board's last square in that direction.  That square is
// always empty, since the board keeps a margin past the tiles, so each tile
// pushes that edge of the board further out.
async function placeLine(count, direction) {
  for (let i = 0; i < count; i++) {
    const { top, left, rows, cols } = await page.board();
    const to = direction === 'across' ? square(3, left + cols - 1) : square(top + rows - 1, 3);
    await page.drag(`${await page.filledSlot()} .tile`, to);
  }
}

// The rack spans the page's width, so it's the measure of how wide that is.
const pageWidth = async () => (await page.box('#rack')).width;

test('a new game has the smallest board, as wide as the page', async () => {
  assert.deepEqual(await page.board(), { top: 0, left: 0, rows: MIN_SIZE, cols: MIN_SIZE });
  const board = await page.box('#board');
  assert.ok(Math.abs(board.width - (await pageWidth())) < 1);
  assert.ok(Math.abs(board.height - board.width) < 1);
});

test('a tile on the edge of the smallest board slides the board, which keeps its size', async () => {
  await page.drag(`${await page.filledSlot()} .tile`, square(0, 3));
  assert.deepEqual(await page.board(), { top: -MARGIN, left: 0, rows: MIN_SIZE, cols: MIN_SIZE });
  assert.notEqual(await page.letterIn(square(0, 3)), null);
});

test('a wide board fills the page\'s width, with smaller squares', async () => {
  const before = await page.box(square(0, 0));
  await placeLine(MIN_SIZE, 'across');
  const { top, left, rows, cols } = await page.board();
  assert.equal(rows, MIN_SIZE);
  assert.ok(cols > MIN_SIZE, `${cols} columns`);
  const board = await page.box('#board');
  assert.ok(Math.abs(board.width - (await pageWidth())) < 1);
  assert.ok(board.height < board.width);
  assert.ok((await page.box(square(top, left))).width < before.width);
});

test('a tall board is as tall as the page is wide, narrower, and centered', async () => {
  await placeLine(MIN_SIZE, 'down');
  const { rows, cols } = await page.board();
  assert.equal(cols, MIN_SIZE);
  assert.ok(rows > MIN_SIZE, `${rows} rows`);
  const board = await page.box('#board');
  const rack = await page.box('#rack');
  assert.ok(Math.abs(board.height - rack.width) < 1);
  assert.ok(board.width < rack.width);
  assert.ok(Math.abs((board.left - rack.left) - (rack.right - board.right)) < 1);
});

test('a tile dropped beside a narrow board goes back', async () => {
  await placeLine(MIN_SIZE, 'down');
  const from = await page.filledSlot();
  const letter = await page.letterIn(from);
  const board = await page.box('#board');
  await page.drag(`${from} .tile`, { x: board.left / 2, y: (board.top + board.bottom) / 2 });
  assert.equal(await page.letterIn(from), letter);
});

test('Clear Board brings back the smallest board', async () => {
  await placeLine(MIN_SIZE, 'across');
  await page.click('#clear-board');
  const { rows, cols } = await page.board();
  assert.deepEqual([rows, cols], [MIN_SIZE, MIN_SIZE]);
});

test('letters on the board shrink with its squares', async () => {
  // Return the size of a board tile's letter, and its share of the tile's width.
  const letter = () => page.evaluate(`(() => {
    const tile = document.querySelector('#board .tile');
    const size = parseFloat(getComputedStyle(tile).fontSize);
    return { size, share: size / tile.offsetWidth };
  })()`);
  await page.drag(`${await page.filledSlot()} .tile`, square(3, 3));
  const before = await letter();
  await placeLine(MIN_SIZE, 'across');
  const after = await letter();
  assert.ok(after.size < before.size, `${after.size}px isn't smaller than ${before.size}px`);
  assert.ok(Math.abs(after.share - before.share) < 0.02, `${after.share} vs ${before.share}`);
});

test('tiles in the rack have letters in the same proportion as on the board', async () => {
  // Return a letter's share of its tile's width.
  const share = (selector) => page.evaluate(`(() => {
    const tile = document.querySelector(${JSON.stringify(selector)});
    return parseFloat(getComputedStyle(tile).fontSize) / tile.offsetWidth;
  })()`);
  await page.drag(`${await page.filledSlot()} .tile`, square(3, 3));
  assert.ok(Math.abs((await share('#rack .tile')) - (await share('#board .tile'))) < 0.02);
});

// Record every square that starts sliding after this is called, as "row,col".
// Stand-ins for squares leaving the board are recorded as "row,col leaving".
const watchSlides = () => page.evaluate(`(() => {
  window.slid = [];
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (...args) {
    const leaving = this.classList.contains('leaving') ? ' leaving' : '';
    window.slid.push(this.dataset.row + ',' + this.dataset.col + leaving);
    return animate.apply(this, args);
  };
})()`);

const slid = () => page.evaluate('window.slid');

// Place a tile, then drop another on the board's right edge, which moves the
// board.  Return the squares with tiles.
async function moveBoard() {
  await page.drag(`${await page.filledSlot()} .tile`, square(3, 3));
  await watchSlides();
  const { left, cols } = await page.board();
  const edge = [3, left + cols - 1];
  await page.drag(`${await page.filledSlot()} .tile`, square(...edge));
  return ['3,3', edge.join(',')];
}

test('when the board moves, every square slides, carrying the tiles', async () => {
  const tiles = await moveBoard();
  const places = (await slid()).filter((place) => !place.endsWith('leaving'));
  const { rows, cols } = await page.board();
  assert.equal(new Set(places).size, rows * cols);
  assert.equal(places.length, rows * cols);
  assert.ok(tiles.every((place) => places.includes(place)));
});

test('squares that leave the board slide out, then are removed', async () => {
  const { top, rows } = await page.board();
  await moveBoard();
  const leaving = (await slid()).filter((place) => place.endsWith('leaving'));
  assert.equal(leaving.length, rows, 'a column leaves');
  assert.ok(leaving.every((place) => Number(place.split(',')[0]) >= top));
  await waitFor(async () => (await page.evaluate("document.querySelectorAll('.leaving').length")) === 0, 'the stand-ins to go');
});

test('the board clips squares at its edges only while they slide', async () => {
  const clipped = () => page.evaluate(`getComputedStyle(document.querySelector('#board')).overflow === 'clip'`);
  await page.send('Animation.enable');
  await page.send('Animation.setPlaybackRate', { playbackRate: 0.05 });
  try {
    await moveBoard();
    assert.equal(await clipped(), true);
  } finally {
    await page.send('Animation.setPlaybackRate', { playbackRate: 1 });
  }
  await waitFor(async () => !(await clipped()), 'the clipping to end');
});

test('a move that leaves the board alone slides nothing', async () => {
  await page.drag(`${await page.filledSlot()} .tile`, square(3, 3));
  await watchSlides();
  await page.drag(`${await page.filledSlot()} .tile`, square(4, 4));
  assert.deepEqual(await slid(), []);
});

test('with reduced motion, nothing slides', async () => {
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  try {
    await moveBoard();
    assert.deepEqual(await slid(), []);
  } finally {
    await page.send('Emulation.setEmulatedMedia', { features: [] });
  }
});

test('a board change during a slide starts from where the squares are', async () => {
  await page.drag(`${await page.filledSlot()} .tile`, square(3, 3));
  const newGame = await page.center('#new-game');
  const pitch = (await page.box(square(0, 1))).left - (await page.box(square(0, 0))).left;
  await page.send('Animation.enable');
  await page.send('Animation.setPlaybackRate', { playbackRate: 0.05 });
  try {
    // Slide the board a column left, so the column that left has stand-ins.
    const { left, cols } = await page.board();
    await page.drag(`${await page.filledSlot()} .tile`, square(3, left + cols - 1));
    assert.ok(await page.evaluate(`document.querySelectorAll('.leaving').length > 0`));

    // Start a new game, which moves the board back, while it's still sliding.
    // The click is sent directly, since `click` would wait for the slide.
    for (const [type, buttons] of [['mousePressed', 1], ['mouseReleased', 0]]) {
      await page.send('Input.dispatchMouseEvent', { type, buttons, button: 'left', clickCount: 1, ...newGame });
    }
    const centers = await page.evaluate(`[...document.querySelectorAll('#board .square[data-row="0"]:not(.leaving)')]
      .map((square) => square.getBoundingClientRect())
      .map((box) => box.left + box.width / 2)`);
    for (let i = 1; i < centers.length; i++) {
      assert.ok(Math.abs(centers[i] - centers[i - 1] - pitch) < 2, `squares ${centers[i] - centers[i - 1]}px apart`);
    }
  } finally {
    await page.send('Animation.setPlaybackRate', { playbackRate: 1 });
  }
});
