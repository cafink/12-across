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

test('a tile drags from the rack onto the board', async () => {
  const from = await page.filledSlot();
  const letter = await page.letterIn(from);
  await page.drag(`${from} .tile`, square(3, 3));
  assert.equal(await page.letterIn(square(3, 3)), letter);
  assert.equal(await page.letterIn(from), null);
});

test('a tile drags from one square to another', async () => {
  await page.drag(`${await page.filledSlot()} .tile`, square(3, 3));
  const letter = await page.letterIn(square(3, 3));
  await page.drag(`${square(3, 3)} .tile`, square(4, 5));
  assert.equal(await page.letterIn(square(4, 5)), letter);
  assert.equal(await page.letterIn(square(3, 3)), null);
});

test('a tile dropped on a taken square goes back', async () => {
  await page.drag(`${await page.filledSlot()} .tile`, square(3, 3));
  const placed = await page.letterIn(square(3, 3));
  const from = await page.filledSlot();
  const letter = await page.letterIn(from);
  await page.drag(`${from} .tile`, square(3, 3));
  assert.equal(await page.letterIn(square(3, 3)), placed);
  assert.equal(await page.letterIn(from), letter);
});

test('a tile dropped away from the board and rack goes back', async () => {
  const from = await page.filledSlot();
  const letter = await page.letterIn(from);
  await page.drag(`${from} .tile`, 'h1');
  assert.equal(await page.letterIn(from), letter);
  assert.deepEqual(await page.count(), { board: 0, rack: TILE_COUNT });
});

test('a tile drags from the board to an empty rack slot', async () => {
  const from = await page.filledSlot();
  const letter = await page.letterIn(from);
  await page.drag(`${from} .tile`, square(3, 3));
  const to = await page.emptySlot();
  await page.drag(`${square(3, 3)} .tile`, to);
  assert.equal(await page.letterIn(to), letter);
  assert.deepEqual(await page.count(), { board: 0, rack: TILE_COUNT });
});

test('a tile drags from one rack slot to another', async () => {
  await page.drag(`${await page.filledSlot()} .tile`, square(3, 3));
  const from = await page.filledSlot();
  const to = await page.emptySlot();
  const letter = await page.letterIn(from);
  await page.drag(`${from} .tile`, to);
  assert.equal(await page.letterIn(to), letter);
  assert.equal(await page.letterIn(from), null);
});

test('Clear Board returns every tile to the rack', async () => {
  const cols = [2, 3, 4];
  for (const col of cols) await page.drag(`${await page.filledSlot()} .tile`, square(3, col));
  assert.deepEqual(await page.count(), { board: cols.length, rack: TILE_COUNT - cols.length });
  await page.click('#clear-board');
  assert.deepEqual(await page.count(), { board: 0, rack: TILE_COUNT });
});

test('a tile drags by touch, onto the board and around it', async () => {
  const from = await page.filledSlot();
  const letter = await page.letterIn(from);
  await page.drag(`${from} .tile`, square(2, 2), { touch: true });
  assert.equal(await page.letterIn(square(2, 2)), letter);
  await page.drag(`${square(2, 2)} .tile`, square(5, 3), { touch: true });
  assert.equal(await page.letterIn(square(5, 3)), letter);
  assert.equal(await page.letterIn(square(2, 2)), null);
});

test('dragging by touch does not scroll the page', async () => {
  await page.drag(`${await page.filledSlot()} .tile`, square(1, 1), { touch: true });
  assert.equal(await page.evaluate('window.scrollY'), 0);
});
