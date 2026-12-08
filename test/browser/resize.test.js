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

for (const direction of ['across', 'down']) {
  test(`a board that grows ${direction} stays square and as wide as the page, with smaller squares`, async () => {
    const before = await page.box(square(0, 0));
    await placeLine(MIN_SIZE, direction);
    const { top, left, rows, cols } = await page.board();
    assert.ok(rows > MIN_SIZE, `${rows} rows`);
    assert.equal(cols, rows);
    const board = await page.box('#board');
    assert.ok(Math.abs(board.width - (await pageWidth())) < 1);
    assert.ok(Math.abs(board.height - board.width) < 1);
    assert.ok((await page.box(square(top, left))).width < before.width);
  });
}

test('the rack and buttons below the board stay put as it grows and shrinks', async () => {
  // Allow for rounding, since the squares' heights are fractions of a pixel.
  const tops = async () => [(await page.box('#rack')).top, (await page.box('#new-game')).top];
  const before = await tops();
  const unmoved = async () => (await tops()).every((top, i) => Math.abs(top - before[i]) < 1);
  await placeLine(MIN_SIZE, 'across');
  assert.ok(await unmoved(), 'moved when the board grew');
  await page.click('#clear-board');
  assert.ok(await unmoved(), 'moved when the board shrank');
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

test('when the board moves diagonally, every square passing through view slides', async () => {
  // A tile in the bottom right corner moves the board's rows and columns down
  // and to the right, so everything on screen shifts up and to the left.
  const before = await page.board();
  await watchSlides();
  await page.drag(`${await page.filledSlot()} .tile`, square(MIN_SIZE - 1, MIN_SIZE - 1));
  const after = await page.board();
  assert.ok(after.top > before.top && after.left > before.left, 'the board moved diagonally');

  // Squares in the rectangle spanning both boards that aren't on the new one
  // should slide out, including the corners that were on neither.
  const expected = [];
  const within = (board, row, col) => row >= board.top && row < board.top + board.rows
    && col >= board.left && col < board.left + board.cols;
  for (let row = before.top; row < after.top + after.rows; row++) {
    for (let col = before.left; col < after.left + after.cols; col++) {
      if (!within(after, row, col)) expected.push(`${row},${col} leaving`);
    }
  }
  const leaving = (await slid()).filter((place) => place.endsWith('leaving'));
  assert.deepEqual(leaving.sort(), expected.sort());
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
  // These measure the page as it is, without waiting for a slide to end, as
  // `box` and `click` would.
  const spacing = () => page.evaluate(`[...document.querySelectorAll('#board .square[data-row="0"]:not(.leaving)')]
    .map((square) => square.getBoundingClientRect())
    .map((box) => box.left + box.width / 2)
    .map((x, i, xs) => x - xs[i - 1])
    .slice(1)`);
  const newGame = () => page.evaluate(`(() => {
    const box = document.querySelector('#new-game').getBoundingClientRect();
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  })()`);

  await page.drag(`${await page.filledSlot()} .tile`, square(3, 3));
  await page.send('Animation.enable');
  await page.send('Animation.setPlaybackRate', { playbackRate: 0.05 });
  try {
    // Move the board with a tile on its right edge, so squares leave it and
    // have stand-ins.
    const { left, cols } = await page.board();
    await page.drag(`${await page.filledSlot()} .tile`, square(3, left + cols - 1));
    assert.ok(await page.evaluate(`document.querySelectorAll('.leaving').length > 0`));

    // Start a new game, which moves the board back, while it's still sliding.
    const before = await spacing();
    const button = await newGame();
    for (const [type, buttons] of [['mousePressed', 1], ['mouseReleased', 0]]) {
      await page.send('Input.dispatchMouseEvent', { type, buttons, button: 'left', clickCount: 1, ...button });
    }
    assert.deepEqual(await page.board(), { top: 0, left: 0, rows: MIN_SIZE, cols: MIN_SIZE }, 'a new game started');

    // The new slide's squares start as far apart as the old ones were.
    const after = await spacing();
    for (const gap of after) {
      assert.ok(Math.abs(gap - before[0]) < 2, `squares ${gap}px apart, not ${before[0]}px`);
    }
  } finally {
    await page.send('Animation.setPlaybackRate', { playbackRate: 1 });
  }
});
