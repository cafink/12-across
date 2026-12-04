// Where a dragged tile lands: on the space under its center, or the nearest
// space when its center is between them.

import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { TILE_COUNT } from '../../site/js/rules.js';
import { openBrowser, square } from './browser.js';

let page;

before(async () => {
  page = await openBrowser();
});

beforeEach(() => page.load());

after(() => page.close());

// Return board squares w/ tiles as "row,col".
const placed = () => page.evaluate(`[...document.querySelectorAll('#board .tile')]
  .map((tile) => tile.parentElement.dataset.row + ',' + tile.parentElement.dataset.col)`);

for (const [edge, grab, touch] of [
  ['left edge, by mouse', { x: 0.02, y: 0.5 }, false],
  ['bottom edge, by mouse', { x: 0.5, y: 0.98 }, false],
  ['right edge, by touch', { x: 0.98, y: 0.5 }, true],
]) {
  test(`a tile grabbed near its ${edge} lands under its center`, async () => {
    const from = await page.filledSlot();
    const letter = await page.letterIn(from);

    // Make sure the pointer ends up outside the target square, or the test
    // couldn't tell the tile's center from the pointer.
    const tile = await page.box(`${from} .tile`);
    const target = await page.box(square(4, 4));
    const reach = (fraction, size) => Math.abs(fraction - 0.5) * size;
    assert.ok(reach(grab.x, tile.width) > target.width / 2 || reach(grab.y, tile.height) > target.height / 2);

    await page.drag(`${from} .tile`, square(4, 4), { grab, touch });
    assert.deepEqual(await placed(), ['4,4']);
    assert.equal(await page.letterIn(square(4, 4)), letter);
  });
}

test('a tile whose center is in a gap lands on the nearer square', async () => {
  const left = await page.box(square(4, 4));
  const right = await page.box(square(4, 5));
  const gap = right.left - left.right;
  const y = (left.top + left.bottom) / 2;
  await page.drag(`${await page.filledSlot()} .tile`, { x: left.right + gap / 4, y });
  assert.deepEqual(await placed(), ['4,4']);
  await page.drag(`${await page.filledSlot()} .tile`, { x: right.left - gap / 4, y }, { touch: true });
  assert.deepEqual(await placed(), ['4,4', '4,5']);
});

test('a tile whose center is where four squares meet lands on one of them', async () => {
  const { right, bottom } = await page.box(square(4, 4));
  await page.drag(`${await page.filledSlot()} .tile`, { x: right + 1, y: bottom + 1 });
  const landed = await placed();
  assert.equal(landed.length, 1);
  assert.ok(['4,4', '4,5', '5,4', '5,5'].includes(landed[0]), landed[0]);
});

test('a tile whose center is in the rack\'s padding lands in the nearest slot', async () => {
  const from = await page.filledSlot();
  const letter = await page.letterIn(from);
  await page.drag(`${from} .tile`, square(4, 4));
  const empty = await page.box(from);
  const rack = await page.box('#rack');
  await page.drag(`${square(4, 4)} .tile`, { x: (empty.left + empty.right) / 2, y: (rack.top + empty.top) / 2 });
  assert.equal(await page.letterIn(from), letter);
});

test('a tile whose center is between the board and the rack goes back', async () => {
  const from = await page.filledSlot();
  const letter = await page.letterIn(from);
  const board = await page.box('#board');
  const rack = await page.box('#rack');
  await page.drag(`${from} .tile`, { x: (board.left + board.right) / 2, y: (board.bottom + rack.top) / 2 });
  assert.equal(await page.letterIn(from), letter);
  assert.deepEqual(await page.count(), { board: 0, rack: TILE_COUNT });
});
