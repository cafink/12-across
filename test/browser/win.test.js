// Winning: the message, the celebration, and what happens after.

import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { solve } from '../../site/js/solver.js';
import { SOLVABLE_FILE } from '../../site/js/word-files.js';
import { TILE_COUNT } from '../../site/js/rules.js';
import { openBrowser, slot, square, waitFor } from './browser.js';

const words = readFileSync(new URL(`../../site/words/${SOLVABLE_FILE}`, import.meta.url), 'utf8').trimEnd().split('\n');

let page;

before(async () => {
  page = await openBrowser();
});

beforeEach(() => page.load());

after(() => page.close());

const message = () => page.evaluate(`document.querySelector('#message').textContent`);
const has = (selector, name) => page.evaluate(`document.querySelector(${JSON.stringify(selector)}).classList.contains(${JSON.stringify(name)})`);
const animations = (selector) => page.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((element) => getComputedStyle(element).animationName)`);

// Solve the game on the page by dragging tiles from the rack, and return the
// squares used, in the order they were filled.  The first tile goes in the
// middle of the board, and every other one next to an already-placed tile, so
// each lands on the board as it grows.
async function solveGame() {
  const letters = await page.evaluate(`[...document.querySelectorAll('#rack .tile')].map((tile) => tile.textContent)`);
  const solution = solve(letters, words, { maxSteps: 1e6 });
  assert.ok(solution, `no solution for ${letters.join('')}`);

  const order = [solution[0]];
  for (let i = 0; i < order.length; i++) {
    for (const tile of solution) {
      const touching = Math.abs(tile.row - order[i].row) + Math.abs(tile.col - order[i].col) === 1;
      if (touching && !order.includes(tile)) order.push(tile);
    }
  }

  const shift = { row: 3 - order[0].row, col: 3 - order[0].col };
  const squares = [];
  for (const tile of order) {
    const from = await page.evaluate(`[...document.querySelectorAll('#rack .slot')]
      .find((slot) => slot.querySelector('.tile')?.textContent === ${JSON.stringify(tile.letter)}).dataset.slot`);
    const to = square(tile.row + shift.row, tile.col + shift.col);
    await page.drag(`${slot(from)} .tile`, to);
    squares.push(to);
  }
  await waitFor(async () => (await message()).startsWith('Solved!'), 'the win message');
  return squares;
}

test('solving the game shows the win message and celebrates', async () => {
  const { top } = await page.box('#board');
  await solveGame();
  assert.match(await message(), /^Solved! Your words: [a-z]+(, [a-z]+)+$/);
  assert.ok(await has('#board', 'solved'));
  assert.ok(await has('#board', 'celebrate'));
  assert.ok(await has('#new-game', 'next'));
  assert.ok((await animations('#board .tile')).every((name) => name === 'solved-wave'));
  assert.equal((await page.box('#board')).top, top, 'the message moved the board');
});

test('a tap after winning neither replays the celebration nor rewrites the message', async () => {
  const [first] = await solveGame();
  await page.evaluate(`window.headline = document.querySelector('#message .headline')`);
  await page.click(`${first} .tile`);
  assert.ok(!(await has('#board', 'celebrate')));
  assert.ok(await page.evaluate(`window.headline === document.querySelector('#message .headline')`));
});

test('moving a tile away after winning clears the win', async () => {
  const [first] = await solveGame();
  await page.drag(`${first} .tile`, await page.emptySlot());
  assert.equal(await message(), '');
  assert.ok(!(await has('#board', 'solved')));
  assert.ok(!(await has('#new-game', 'next')));
});

test('solving again celebrates again', async () => {
  const last = (await solveGame()).at(-1);
  const to = await page.emptySlot();
  await page.drag(`${last} .tile`, to);
  await page.drag(`${to} .tile`, last);
  assert.ok(await has('#board', 'celebrate'));
});

test('with reduced motion, a win shows without animating', async () => {
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  try {
    await solveGame();
    assert.ok(await has('#board', 'solved'));
    assert.ok((await animations('#board .tile, #new-game')).every((name) => name === 'none'));
  } finally {
    await page.send('Emulation.setEmulatedMedia', { features: [] });
  }
});

test('New Game clears the win', async () => {
  await solveGame();
  await page.click('#new-game');
  assert.equal(await message(), '');
  assert.ok(!(await has('#board', 'solved')));
  assert.ok(!(await has('#new-game', 'next')));
  assert.deepEqual(await page.count(), { board: 0, rack: TILE_COUNT });
});
