// The frame around the empty space a dragged tile would land on, and the tinted
// row and column through it on the board.

import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { openBrowser, square } from './browser.js';

let page;

before(async () => {
  page = await openBrowser();
});

beforeEach(() => page.load());

after(() => page.close());

// Return highlighted spaces as "row,col" or "slot n".
const highlighted = () => page.evaluate(`[...document.querySelectorAll('.drop-target')]
  .map((space) => space.classList.contains('slot') ? 'slot ' + space.dataset.slot : space.dataset.row + ',' + space.dataset.col)`);

// Return tinted squares as "row,col".
const tinted = () => page.evaluate(`[...document.querySelectorAll('.drop-line')]
  .map((square) => square.dataset.row + ',' + square.dataset.col)`);

// Start dragging the rack's 1st tile.
async function dragFromRack(options) {
  return page.startDrag(`${await page.filledSlot()} .tile`, options);
}

test('an empty square under a dragged tile is highlighted, with its row and column', async () => {
  const drag = await dragFromRack();
  await drag.moveTo(square(4, 2));
  assert.deepEqual(await highlighted(), ['4,2']);
  const lines = await tinted();
  const { rows, cols } = await page.board();
  assert.equal(lines.length, rows + cols - 1);
  assert.ok(lines.every((place) => place.startsWith('4,') || place.endsWith(',2')), lines.join(' '));
  await drag.release();
});

test('only one square is highlighted as the tile moves', async () => {
  const drag = await dragFromRack();
  await drag.moveTo(square(4, 2));
  await drag.moveTo(square(6, 5));
  assert.deepEqual(await highlighted(), ['6,5']);
  assert.ok((await tinted()).every((place) => place.startsWith('6,') || place.endsWith(',5')));
  await drag.release();
});

test('a taken square is not highlighted', async () => {
  await page.drag(`${await page.filledSlot()} .tile`, square(4, 5));
  const drag = await dragFromRack();
  await drag.moveTo(square(4, 5));
  assert.deepEqual(await highlighted(), []);
  assert.deepEqual(await tinted(), []);
  await drag.release();
});

test('in a gap, the nearer square is highlighted, unless it\'s taken', async () => {
  await page.drag(`${await page.filledSlot()} .tile`, square(4, 5));
  const left = await page.box(square(4, 4));
  const right = await page.box(square(4, 5));
  const gap = right.left - left.right;
  const y = (left.top + left.bottom) / 2;
  const drag = await dragFromRack();
  await drag.moveTo({ x: left.right + gap / 4, y });
  assert.deepEqual(await highlighted(), ['4,4']);
  await drag.moveTo({ x: right.left - gap / 4, y });
  assert.deepEqual(await highlighted(), []);
  await drag.release();
});

test('a tile over its own space highlights nothing', async () => {
  const from = await page.filledSlot();
  const drag = await page.startDrag(`${from} .tile`);
  const home = await page.center(from);
  await drag.moveTo({ x: home.x + 3, y: home.y + 3 });
  assert.deepEqual(await highlighted(), []);
  await drag.moveTo(square(3, 3));
  await drag.release();
  const back = await page.startDrag(`${square(3, 3)} .tile`);
  await back.moveTo(square(3, 4));
  await back.moveTo(square(3, 3));
  assert.deepEqual(await highlighted(), []);
  assert.deepEqual(await tinted(), []);
  await back.release();
});

test('nothing is highlighted between the board and the rack', async () => {
  const board = await page.box('#board');
  const rack = await page.box('#rack');
  const drag = await dragFromRack();
  await drag.moveTo({ x: (board.left + board.right) / 2, y: (board.bottom + rack.top) / 2 });
  assert.deepEqual(await highlighted(), []);
  await drag.release();
});

test('an empty rack slot is highlighted, without lines on the board', async () => {
  await page.drag(`${await page.filledSlot()} .tile`, square(3, 3));
  const to = await page.emptySlot();
  const drag = await page.startDrag(`${square(3, 3)} .tile`);
  await drag.moveTo(to);
  assert.deepEqual(await highlighted(), [`slot ${to.match(/\d+/)[0]}`]);
  assert.deepEqual(await tinted(), []);
  await drag.release();
});

test('the highlight goes away after a drop', async () => {
  const drag = await dragFromRack();
  await drag.moveTo(square(4, 2));
  await drag.release();
  assert.deepEqual(await highlighted(), []);
  assert.deepEqual(await tinted(), []);
});

test('the highlight goes away when a touch drag is cancelled', async () => {
  const drag = await dragFromRack({ touch: true });
  await drag.moveTo(square(4, 2));
  assert.deepEqual(await highlighted(), ['4,2']);
  await drag.cancel();
  assert.deepEqual(await highlighted(), []);
  assert.deepEqual(await tinted(), []);
});
