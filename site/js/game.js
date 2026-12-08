// The game's state: the tiles and where each one is.

import { TILE_COUNT, checkBoard } from './rules.js';

// The board is never smaller than this in either direction.
export const MIN_SIZE = 8;

// How many empty rows or cols beyond the outermost tiles.
export const MARGIN = 2;

export const RACK_SLOTS = TILE_COUNT;

// Fisher-Yates shuffle for the tile rack.
function shuffle(items, random) {
  const shuffled = [...items];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

// Start a game from a puzzle, with the tiles shuffled into the rack.  `random`
// is a function like `Math.random`.  Each tile has an ID, so the page can tell
// same-letter tiles apart.  A tile in the rack has a `slot`, and one on the
// board has a `row` & `col`.  The board covers `rows` rows and `cols` columns,
// starting from the `top` `left`.
export function startGame(puzzle, random = Math.random) {
  const slots = shuffle([...Array(RACK_SLOTS).keys()], random);
  return {
    puzzle,
    board: { top: 0, left: 0, rows: MIN_SIZE, cols: MIN_SIZE },
    tiles: puzzle.letters.map((letter, id) => ({ id, letter, slot: slots[id], row: null, col: null })),
  };
}

// Return board tiles to be passed to `checkBoard` in rules.js.
export function placedTiles(game) {
  return game.tiles.filter((tile) => tile.row !== null);
}

export function rackTiles(game) {
  return game.tiles.filter((tile) => tile.slot !== null);
}

export function isOnBoard(board, row, col) {
  const { top, left, rows, cols } = board;
  return row >= top && row < top + rows && col >= left && col < left + cols;
}

function isTaken(game, place) {
  return game.tiles.some((tile) =>
    'slot' in place ? tile.slot === place.slot : tile.row === place.row && tile.col === place.col);
}

// Move a tile to a place: either `{ row, col }` on the board or `{ slot }` in
// the rack.  Return whether it moved.  It doesn't move if the place is
// occupied (even by the same tile), or if it isn't on the board or rack.
export function moveTile(game, id, place) {
  const valid = 'slot' in place
    ? Number.isInteger(place.slot) && place.slot >= 0 && place.slot < RACK_SLOTS
    : Number.isInteger(place.row) && Number.isInteger(place.col) && isOnBoard(game.board, place.row, place.col);
  if (!valid || isTaken(game, place)) return false;

  const tile = game.tiles.find((candidate) => candidate.id === id);
  tile.slot = place.slot ?? null;
  tile.row = place.row ?? null;
  tile.col = place.col ?? null;
  fitBoard(game);
  return true;
}

// Return how long one side of the board must be to show the tiles at
// `positions` + the margins, but not less than `MIN_SIZE`.
function neededSize(positions) {
  if (positions.length === 0) return MIN_SIZE;
  return Math.max(MIN_SIZE, Math.max(...positions) - Math.min(...positions) + 1 + 2 * MARGIN);
}

// Return where one direction of the board should start, now that it's `size`
// long instead of `oldSize`.  New rows/cols go on the side w/ less empty space,
// and removed ones come off the side with more, so the space around the tiles
// tends to stay even.  If its size is the same, it only moves to keep the
// margins.
function startOf(positions, start, oldSize, size) {
  if (positions.length === 0) return start;
  const low = Math.min(...positions);
  const high = Math.max(...positions);

  // It can start anywhere from where all the change is before the tiles to
  // where it's all after them.  Pick the start nearest to the one that leaves
  // as much space before the tiles as after.
  const [first, last] = [start, start - (size - oldSize)].sort((a, b) => a - b);
  const even = Math.round((low + high + 1 - size) / 2) || 0; // Not -0.
  const chosen = Math.min(Math.max(even, first), last);
  return Math.min(Math.max(chosen, high + MARGIN - size + 1), low - MARGIN);
}

// Resize the board to fit the tiles on it (keeping it square).
function fitBoard(game) {
  const tiles = placedTiles(game);
  const rows = tiles.map((tile) => tile.row);
  const cols = tiles.map((tile) => tile.col);
  const { top, left, rows: oldSize } = game.board;
  const size = Math.max(neededSize(rows), neededSize(cols));
  game.board = {
    top: startOf(rows, top, oldSize, size),
    left: startOf(cols, left, oldSize, size),
    rows: size,
    cols: size,
  };
}

export function returnAllToRack(game) {
  const taken = new Set(rackTiles(game).map((tile) => tile.slot));
  const openSlots = [...Array(RACK_SLOTS).keys()].filter((slot) => !taken.has(slot));
  const onBoard = placedTiles(game).sort((a, b) => a.row - b.row || a.col - b.col);
  onBoard.forEach((tile, i) => moveTile(game, tile.id, { slot: openSlots[i] }));
}

// Check the board with `isWord`, a function that returns whether a word is
// valid.  Return whether the game is solved, the IDs of tiles that are part of
// at least one valid word, and the valid words.
export function checkGame(game, isWord) {
  const tiles = placedTiles(game);
  const { words, solved } = checkBoard(tiles, isWord);
  const idAt = new Map(tiles.map((tile) => [`${tile.row},${tile.col}`, tile.id]));
  const validTiles = new Set();
  const validWords = [];
  for (const { word, row, col, direction, valid } of words) {
    if (!valid) continue;
    validWords.push(word);
    for (let i = 0; i < word.length; i++) {
      const key = direction === 'down' ? `${row + i},${col}` : `${row},${col + i}`;
      validTiles.add(idAt.get(key));
    }
  }
  return { solved, validTiles, words: validWords };
}
