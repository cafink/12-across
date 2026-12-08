import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRandom } from '../site/js/dice.js';
import {
  checkGame,
  MARGIN,
  MIN_SIZE,
  RACK_SLOTS,
  moveTile,
  placedTiles,
  rackTiles,
  returnAllToRack,
  startGame,
} from '../site/js/game.js';
import { TILE_COUNT, checkBoard } from '../site/js/rules.js';

const puzzle = { letters: [...'aabeiklmnrst'], solution: [] };
const findOpenSlot = (game) => [...Array(RACK_SLOTS).keys()].find((slot) => !rackTiles(game).some((tile) => tile.slot === slot));

// Put tiles on the board from a picture, taking each letter from the rack.  The
// optional offset moves the whole picture.  Like a player, it places each tile
// next to one already placed, where it can, so every tile lands on the board as
// the board slides and grows.  Every move must succeed.
function place(game, lines, rowOffset = 0, colOffset = 0) {
  const squares = [];
  lines.forEach((line, row) => [...line].forEach((letter, col) => {
    if (letter !== '.') squares.push({ row: row + rowOffset, col: col + colOffset, letter });
  }));

  // Start from the first square in reading order, then add squares that touch
  // one already in the order.  A separate group starts again the same way.
  const order = [];
  for (const start of squares) {
    if (order.includes(start)) continue;
    for (let i = order.push(start) - 1; i < order.length; i++) {
      for (const square of squares) {
        const touching = Math.abs(square.row - order[i].row) + Math.abs(square.col - order[i].col) === 1;
        if (touching && !order.includes(square)) order.push(square);
      }
    }
  }

  for (const { row, col, letter } of order) {
    const tile = rackTiles(game).find((candidate) => candidate.letter === letter);
    assert.equal(moveTile(game, tile.id, { row, col }), true, `couldn't place ${letter} at ${row},${col}`);
  }
}

test('a new game starts with every tile in the rack', () => {
  const game = startGame(puzzle, createRandom(1));
  assert.equal(rackTiles(game).length, TILE_COUNT);
  assert.deepEqual(placedTiles(game), []);
});

test('every tile gets its own rack slot', () => {
  const slots = rackTiles(startGame(puzzle, createRandom(1))).map(({ slot }) => slot);
  assert.deepEqual([...slots].sort((a, b) => a - b), [...Array(RACK_SLOTS).keys()]);
});

test('the tiles are shuffled into the rack', () => {
  const bySlot = (game) => rackTiles(game).sort((a, b) => a.slot - b.slot).map(({ letter }) => letter).join('');
  const orders = new Set(Array.from({ length: 20 }, (_, seed) => bySlot(startGame(puzzle, createRandom(seed)))));
  assert.ok(orders.size > 15, `only ${orders.size} different orders`);
});

test('the same random function gives the same rack', () => {
  assert.deepEqual(startGame(puzzle, createRandom(4)), startGame(puzzle, createRandom(4)));
});

test('every tile has its own id, even with repeated letters', () => {
  const ids = startGame(puzzle, createRandom(1)).tiles.map(({ id }) => id);
  assert.equal(new Set(ids).size, TILE_COUNT);
});

test('placed tiles and rack tiles are separate', () => {
  const game = startGame(puzzle, createRandom(1));
  game.tiles[0].slot = null;
  game.tiles[0].row = 3;
  game.tiles[0].col = 4;
  assert.deepEqual(placedTiles(game).map(({ id }) => id), [0]);
  assert.equal(rackTiles(game).length, TILE_COUNT - 1);
});

const lastRowAndCol = (game) => {
  const { top, left, rows, cols } = game.board;
  return [top + rows - 1, left + cols - 1];
};

const at = (game, id) => {
  const { slot, row, col } = game.tiles.find((tile) => tile.id === id);
  return { slot, row, col };
};

test('a tile moves from the rack to the board and back', () => {
  const game = startGame(puzzle, createRandom(1));
  assert.equal(moveTile(game, 0, { row: 2, col: 3 }), true);
  assert.deepEqual(at(game, 0), { slot: null, row: 2, col: 3 });
  assert.equal(moveTile(game, 0, { slot: findOpenSlot(game) }), true);
  assert.equal(at(game, 0).row, null);
  assert.deepEqual(placedTiles(game), []);
});

test('a tile moves around the board and around the rack', () => {
  const game = startGame(puzzle, createRandom(1));
  moveTile(game, 0, { row: 3, col: 3 });
  assert.equal(moveTile(game, 0, { row: 4, col: 4 }), true);
  assert.deepEqual(at(game, 0), { slot: null, row: 4, col: 4 });
  const open = findOpenSlot(game);
  moveTile(game, 1, { row: 1, col: 1 });
  assert.equal(moveTile(game, 2, { slot: open }), true);
  assert.equal(at(game, 2).slot, open);
});

test('a tile dropped on a taken place stays where it was', () => {
  const game = startGame(puzzle, createRandom(1));
  moveTile(game, 0, { row: 4, col: 4 });
  moveTile(game, 1, { row: 4, col: 5 });
  assert.equal(moveTile(game, 1, { row: 4, col: 4 }), false);
  assert.deepEqual(at(game, 1), { slot: null, row: 4, col: 5 });
  const before = at(game, 2);
  assert.equal(moveTile(game, 2, { slot: at(game, 3).slot }), false);
  assert.deepEqual(at(game, 2), before);
});

test('a tile dropped on its own place stays where it was', () => {
  const game = startGame(puzzle, createRandom(1));
  assert.equal(moveTile(game, 0, { slot: at(game, 0).slot }), false);
});

test('tiles can go in the last row and column, but not past the edges', () => {
  const game = startGame(puzzle, createRandom(1));
  const { top, left } = game.board;
  const [bottom, right] = lastRowAndCol(game);
  for (const place of [{ row: bottom + 1, col: left }, { row: top, col: right + 1 }, { row: top - 1, col: left }, { row: top, col: left - 1 }]) {
    assert.equal(moveTile(game, 1, place), false, JSON.stringify(place));
  }
  assert.equal(moveTile(game, 0, { row: bottom, col: right }), true);
  for (const slot of [-1, RACK_SLOTS]) assert.equal(moveTile(game, 1, { slot }), false);
});

test('a solution against the bottom right corner of the board is solved', () => {
  // Another Q-less implementation missed wins with a tile in the last column.
  // This builds a real solution in the corner and checks it.
  const solution = ['.....t.', '....box', '.....g.', 'typical'];
  const game = startGame({ letters: [...'abcgilopttxy'], solution: [] }, createRandom(1));
  const [bottom, right] = lastRowAndCol(game);
  place(game, solution, bottom - solution.length + 1, right - solution[0].length + 1);
  const valid = new Set(['typical', 'toga', 'box']);
  assert.equal(checkBoard(placedTiles(game), (word) => valid.has(word)).solved, true);
});

test('a new game starts with the smallest board', () => {
  const game = startGame(puzzle, createRandom(1));
  assert.deepEqual(game.board, { top: 0, left: 0, rows: MIN_SIZE, cols: MIN_SIZE });
});

test('the board stays put when a tile lands away from its edges', () => {
  const game = startGame(puzzle, createRandom(1));
  moveTile(game, 0, { row: MARGIN, col: MIN_SIZE - 1 - MARGIN });
  assert.deepEqual(game.board, { top: 0, left: 0, rows: MIN_SIZE, cols: MIN_SIZE });
});

test('the smallest board slides to keep a margin around a tile at its edge', () => {
  const game = startGame(puzzle, createRandom(1));
  moveTile(game, 0, { row: 0, col: MIN_SIZE - 1 });
  assert.deepEqual(game.board, { top: -MARGIN, left: MARGIN, rows: MIN_SIZE, cols: MIN_SIZE });
});

// Place tiles in a line, one after another, starting at `row` & `col` and
// stepping by `down` & `across`.
function placeLine(game, count, row, col, down, across) {
  for (let i = 0; i < count; i++) {
    const square = { row: row + i * down, col: col + i * across };
    assert.equal(moveTile(game, i, square), true, JSON.stringify(square));
  }
}

test('the board grows in each direction to keep a margin around the tiles', () => {
  for (const [down, across] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
    const game = startGame(puzzle, createRandom(1));
    placeLine(game, TILE_COUNT, 3, 3, down, across);
    const { top, left } = game.board;
    const [bottom, right] = lastRowAndCol(game);
    const lines = placedTiles(game).map((tile) => (down ? tile.row : tile.col));
    const expected = [Math.min(...lines) - MARGIN, Math.max(...lines) + MARGIN];
    assert.deepEqual(down ? [top, bottom] : [left, right], expected, `${down},${across}`);
  }
});

test('as the board grows, it stays square, and the space around the tiles evens out', () => {
  for (let row = MARGIN; row < MIN_SIZE - MARGIN; row++) {
    const game = startGame(puzzle, createRandom(1));
    placeLine(game, TILE_COUNT, row, MARGIN, 0, 1);
    const { top, rows, cols } = game.board;
    assert.equal(rows, cols);
    const above = row - top;
    const below = top + rows - 1 - row;
    assert.ok(Math.abs(above - below) <= 1, `row ${row}: ${above} rows above, ${below} below`);
  }
});

test('lines added at once each go where there\'s less space, with ties below', () => {
  for (let row = MARGIN; row < MIN_SIZE - MARGIN; row++) {
    // Tiles spanning the starting board's middle across, then one on its right
    // edge, which needs `MARGIN` more columns, and so as many more rows.
    const game = startGame(puzzle, createRandom(1));
    moveTile(game, 0, { row, col: MARGIN });
    moveTile(game, 1, { row, col: MIN_SIZE - 1 - MARGIN });
    moveTile(game, 2, { row, col: MIN_SIZE - 1 });
    assert.equal(game.board.rows, MIN_SIZE + MARGIN);

    // Add the rows one at a time, each where there's less space.
    let above = row;
    let below = MIN_SIZE - 1 - row;
    for (let i = 0; i < MARGIN; i++) {
      if (above < below) above++;
      else below++;
    }
    const { top, rows } = game.board;
    assert.deepEqual([row - top, top + rows - 1 - row], [above, below], `row ${row}`);
  }
});

test('a board that keeps its size only moves to keep the margins', () => {
  const game = startGame(puzzle, createRandom(1));
  moveTile(game, 0, { row: 3, col: 3 });
  moveTile(game, 1, { row: 4, col: 4 });
  assert.deepEqual(game.board, { top: 0, left: 0, rows: MIN_SIZE, cols: MIN_SIZE });
});

test('the board shrinks back as tiles leave its edges', () => {
  const game = startGame(puzzle, createRandom(1));
  placeLine(game, TILE_COUNT, 3, 0, 0, 1);
  for (let id = TILE_COUNT - 1; id > 0; id--) moveTile(game, id, { slot: findOpenSlot(game) });
  assert.deepEqual(game.board, { top: 0, left: -MARGIN, rows: MIN_SIZE, cols: MIN_SIZE });
});

test('clearing the board leaves the smallest board', () => {
  const game = startGame(puzzle, createRandom(1));
  placeLine(game, TILE_COUNT, 0, 0, 1, 0);
  returnAllToRack(game);
  assert.equal(game.board.rows, MIN_SIZE);
  assert.equal(game.board.cols, MIN_SIZE);
});

test('returning all tiles fills empty slots in reading order', () => {
  const game = startGame(puzzle, createRandom(1));
  const ids = [3, 7, 9];
  [[2, 2], [0, 5], [2, 1]].forEach(([row, col], i) => moveTile(game, ids[i], { row, col }));
  const stayed = rackTiles(game).map((tile) => ({ ...tile }));
  const open = [...Array(RACK_SLOTS).keys()].filter((slot) => !stayed.some((tile) => tile.slot === slot));
  returnAllToRack(game);
  assert.deepEqual(placedTiles(game), []);
  for (const tile of stayed) assert.equal(at(game, tile.id).slot, tile.slot);
  assert.deepEqual([7, 9, 3].map((id) => at(game, id).slot), open);
});

const smallList = new Set(['typical', 'toga', 'box', 'cat']);
const inSmallList = (word) => smallList.has(word);
const letterOf = (game, id) => game.tiles.find((tile) => tile.id === id).letter;

test('tiles in a valid word light up', () => {
  const game = startGame({ letters: [...'abcgilopttxy'], solution: [] }, createRandom(1));
  place(game, ['typical']);
  const { solved, validTiles } = checkGame(game, inSmallList);
  assert.equal(solved, false);
  assert.deepEqual([...validTiles].map((id) => letterOf(game, id)).sort(), [...'acilpty']);
});

test('tiles only in invalid runs stay unlit', () => {
  const game = startGame({ letters: [...'abcgilopttxy'], solution: [] }, createRandom(1));
  place(game, ['typical', '......o']);
  const { validTiles } = checkGame(game, inSmallList);
  assert.equal([...validTiles].some((id) => letterOf(game, id) === 'o'), false);
  assert.equal(validTiles.size, 7);
});

test('a tile in one valid word stays lit even if it is also in an invalid run', () => {
  const game = startGame({ letters: [...'abcgilopttxy'], solution: [] }, createRandom(1));
  place(game, ['typical', '......o']);
  const l = game.tiles.find((tile) => tile.letter === 'l');
  assert.ok(checkGame(game, inSmallList).validTiles.has(l.id));
});

test('a complete board of valid words is solved, with every tile lit', () => {
  const game = startGame({ letters: [...'abcgilopttxy'], solution: [] }, createRandom(1));
  place(game, ['.....t.', '....box', '.....g.', 'typical']);
  const { solved, validTiles } = checkGame(game, inSmallList);
  assert.equal(solved, true);
  assert.equal(validTiles.size, TILE_COUNT);
});

test('a solved board lists its words in reading order', () => {
  const game = startGame({ letters: [...'abcgilopttxy'], solution: [] }, createRandom(1));
  place(game, ['.....t.', '....box', '.....g.', 'typical']);
  assert.deepEqual(checkGame(game, inSmallList).words, ['toga', 'box', 'typical']);
});

test('only valid words are listed', () => {
  const game = startGame({ letters: [...'abcgilopttxy'], solution: [] }, createRandom(1));
  place(game, ['typical', '.......', 'bo']);
  assert.deepEqual(checkGame(game, inSmallList).words, ['typical']);
});

test('an empty board has nothing lit and is not solved', () => {
  const { solved, validTiles } = checkGame(startGame(puzzle, createRandom(1)), inSmallList);
  assert.equal(solved, false);
  assert.equal(validTiles.size, 0);
});
