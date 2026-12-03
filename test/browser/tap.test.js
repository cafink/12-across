import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { DRAG_DISTANCE } from '../../site/js/input.js';
import { TILE_COUNT } from '../../site/js/rules.js';
import { openBrowser, square } from './browser.js';

let page;

before(async () => {
  page = await openBrowser();
});

beforeEach(() => page.load());

after(() => page.close());

const selected = () => page.evaluate(`document.querySelector('.tile.selected')?.textContent ?? null`);

// Click the first tile in the rack, and return its slot and letter.
async function selectRackTile() {
  const from = await page.filledSlot();
  const letter = await page.letterIn(from);
  await page.click(`${from} .tile`);
  return { from, letter };
}

test('tapping a tile selects it', async () => {
  const { letter } = await selectRackTile();
  assert.equal(await selected(), letter);
});

test('tapping an empty square moves the selected tile there', async () => {
  const { from, letter } = await selectRackTile();
  await page.click(square(3, 3));
  assert.equal(await page.letterIn(square(3, 3)), letter);
  assert.equal(await page.letterIn(from), null);
  assert.equal(await selected(), null);
});

test('tapping another tile selects it instead, and nothing moves', async () => {
  const first = await selectRackTile();
  await page.click(square(3, 3));
  const second = await selectRackTile();
  await page.click(`${square(3, 3)} .tile`);
  assert.equal(await selected(), first.letter);
  assert.equal(await page.letterIn(square(3, 3)), first.letter);
  assert.equal(await page.letterIn(second.from), second.letter);
});

test('tapping the selected tile again deselects it', async () => {
  const { from } = await selectRackTile();
  await page.click(`${from} .tile`);
  assert.equal(await selected(), null);
});

test('tapping empty page space deselects', async () => {
  const { from, letter } = await selectRackTile();
  await page.click('h1');
  assert.equal(await selected(), null);
  assert.equal(await page.letterIn(from), letter);
});

test('a selected board tile taps back into an empty rack slot', async () => {
  const { letter } = await selectRackTile();
  await page.click(square(3, 3));
  await page.click(`${square(3, 3)} .tile`);
  const to = await page.emptySlot();
  await page.click(to);
  assert.equal(await page.letterIn(to), letter);
  assert.deepEqual(await page.count(), { board: 0, rack: TILE_COUNT });
});

test('a press that wobbles a few pixels still counts as a tap', async () => {
  const from = await page.filledSlot();
  const letter = await page.letterIn(from);
  await page.click(`${from} .tile`, { x: DRAG_DISTANCE / 2, y: 0 });
  assert.equal(await selected(), letter);
});

test('dragging a tile clears the selection', async () => {
  const { from, letter } = await selectRackTile();
  await page.drag(`${from} .tile`, square(3, 3));
  assert.equal(await page.letterIn(square(3, 3)), letter);
  assert.equal(await selected(), null);
});

test('a tile taps onto the board by touch', async () => {
  const from = await page.filledSlot();
  const letter = await page.letterIn(from);
  await page.tap(`${from} .tile`);
  assert.equal(await selected(), letter);
  await page.tap(square(2, 5));
  assert.equal(await page.letterIn(square(2, 5)), letter);
  assert.equal(await selected(), null);
});

test('New Game clears the selection', async () => {
  await selectRackTile();
  await page.click('#new-game');
  assert.equal(await selected(), null);
  assert.deepEqual(await page.count(), { board: 0, rack: TILE_COUNT });
});
