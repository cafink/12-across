// Draw the game on the page and handle dragging, tapping and buttons.  The game
// logic lives in the other modules, so this file only deals with the page.

import {
  RACK_SLOTS,
  checkGame,
  isOnBoard,
  moveTile,
  placedTiles,
  rackTiles,
  returnAllToRack,
  startGame,
} from './game.js';
import { isDrag, isInside, nearestBox, tap } from './input.js';
import { generatePuzzle } from './puzzle.js';
import { SOLVABLE_FILE, VALID_FILE } from './word-files.js';

const board = document.querySelector('#board');
const rack = document.querySelector('#rack');
const status = document.querySelector('#status');
const message = document.querySelector('#message');
const newGameButton = document.querySelector('#new-game');
const clearButton = document.querySelector('#clear-board');

let solvableWords;
let game;

// The validation list is null until it's loaded.  Words aren't checked until
// then.
let validWords = null;

// Whether the validation list failed to load, so its error message isn't
// cleared when the other list finishes loading.
let validWordsFailed = false;

// The tile being pressed and whether that press has become a drag.
let press = null;

// A tapped tile, waiting for a subsequent tap to tell it where it should go.
let selected = null;

// The empty space that a dragged tile would drop on, which is highlighted.
let dropHighlight = null;

// Whether the board was solved at the last redraw, so the celebration only
// plays when it first becomes solved.
let wasSolved = false;

// The words in the player's solution, shown in the win message.
let shownWords = '';

// The board's size + position at last redraw.  The board only "slides" when it
// changes.
let drawnBoard = null;

// The last square-slide to start.  When this finishes, we can disable clipping.
let lastSlide = null;

// How long the "slide" takes when the board changes size/position.
const SLIDE_MS = 120;

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

async function loadWords(file) {
  const response = await fetch(`words/${file}`);
  if (!response.ok) throw new Error(`Couldn't load ${file}: ${response.status}`);
  return (await response.text()).trimEnd().split('\n');
}

function tileElement(tile, validTiles) {
  const element = document.createElement('div');
  element.className = 'tile';
  element.textContent = tile.letter;
  element.dataset.id = tile.id;
  if (tile.id === selected) element.classList.add('selected');
  if (validTiles.has(tile.id)) element.classList.add('valid');
  return element;
}

// Return a list of empty elements, each with the given class name.
function emptyElements(count, className) {
  return Array.from({ length: count }, () => {
    const element = document.createElement('div');
    element.className = className;
    return element;
  });
}

// Show or clear the win message w/ the winning words.
function showWin(words) {
  const text = words ? words.join(', ') : '';

  // Exit if they haven't changed.  This way, screen readers won't read them
  // again.
  if (text === shownWords) return;

  shownWords = text;
  if (!words) {
    message.replaceChildren();
    return;
  }
  const headline = document.createElement('strong');
  headline.className = 'headline';
  headline.textContent = 'Solved!';
  const list = document.createElement('span');
  list.className = 'words';
  list.textContent = `Your words: ${text}`;
  message.replaceChildren(headline, ' ', list);
}

// Return a function giving the center + width of the square at a given row &
// column, as the board is drawn now.  This works for squares outside the
// board's edges.  Stand-ins for squares that are sliding out aren't on the
// grid, so they're left out.
function gridOf(extent) {
  const squares = board.querySelectorAll('.square:not(.leaving)');
  const first = squares[0].getBoundingClientRect();
  const last = squares[squares.length - 1].getBoundingClientRect();
  const across = (last.left - first.left) / (extent.cols - 1);
  const down = (last.top - first.top) / (extent.rows - 1);
  return (row, col) => ({
    x: first.left + first.width / 2 + (col - extent.left) * across,
    y: first.top + first.height / 2 + (row - extent.top) * down,
    width: first.width,
  });
}

// Add a stand-in for each square of the "old" board that isn't on the new one,
// so it can slide out of view.  When the board "slides" diagonally without
// growing, include the corners that pass through the view.
function addLeavingSquares(old) {
  const now = game.board;
  const at = gridOf(now);
  const area = board.getBoundingClientRect();
  const top = Math.min(old.top, now.top);
  const left = Math.min(old.left, now.left);
  const bottom = Math.max(old.top + old.rows, now.top + now.rows);
  const right = Math.max(old.left + old.cols, now.left + now.cols);
  for (let row = top; row < bottom; row++) {
    for (let col = left; col < right; col++) {
      if (isOnBoard(now, row, col)) continue;
      const { x, y, width } = at(row, col);
      const square = document.createElement('div');
      square.className = 'square leaving';
      square.dataset.row = row;
      square.dataset.col = col;
      square.style.left = `${x - width / 2 - area.left}px`;
      square.style.top = `${y - width / 2 - area.top}px`;
      square.style.width = `${width}px`;
      board.append(square);
    }
  }
}

// After the board changes size/position, slide each square from where it was
// to where it is now, so the whole board seems to move at once.  Tiles ride
// along in their squares.  New squares slide in from past the old board's
// edges, as if they'd been there just out of view all along, and squares that
// leave slide out past the new edges.  The board clips them at its own edges
// until the slide ends.
function slideSquares(wasAt) {
  board.classList.add('sliding');
  let slide;
  for (const square of board.querySelectorAll('.square')) {
    const old = wasAt(Number(square.dataset.row), Number(square.dataset.col));
    const now = square.getBoundingClientRect();
    const dx = old.x - (now.left + now.width / 2);
    const dy = old.y - (now.top + now.height / 2);
    slide = square.animate([
      { translate: `${dx}px ${dy}px`, scale: old.width / now.width },
      { translate: '0 0', scale: 1 },
    ], { duration: SLIDE_MS, easing: 'ease-out' });
  }

  // When the slide ends, stop clipping and remove the squares that slid out
  // (unless another slide has started since then).
  lastSlide = slide;
  const end = () => {
    if (lastSlide !== slide) return;
    board.classList.remove('sliding');
    for (const square of board.querySelectorAll('.leaving')) square.remove();
  };
  slide.addEventListener('finish', end);
  slide.addEventListener('cancel', end);
}

function render() {
  // Redrawing replaces every space, so any highlighted one is gone.
  dropHighlight = null;
  const { solved, validTiles, words } = validWords
    ? checkGame(game, (word) => validWords.has(word))
    : { solved: false, validTiles: new Set(), words: [] };
  const justSolved = solved && !wasSolved;
  wasSolved = solved;
  showWin(solved ? words : null);
  board.classList.toggle('solved', solved);
  board.classList.toggle('celebrate', justSolved);
  newGameButton.classList.toggle('next', solved);

  const old = drawnBoard;
  const changed = old !== null && JSON.stringify(game.board) !== JSON.stringify(old);
  const wasAt = changed && !reducedMotion.matches ? gridOf(old) : null;
  drawnBoard = { ...game.board };

  const { top, left, rows, cols } = game.board;
  board.style.setProperty('--cols', cols);
  const squares = emptyElements(rows * cols, 'square');
  squares.forEach((square, i) => {
    square.dataset.row = top + Math.floor(i / cols);
    square.dataset.col = left + (i % cols);
  });
  // Number the tiles in reading order, so the celebration can sweep across 'em.
  const placed = placedTiles(game).sort((a, b) => a.row - b.row || a.col - b.col);
  placed.forEach((tile, order) => {
    const element = tileElement(tile, validTiles);
    element.style.setProperty('--order', order);
    squares[(tile.row - top) * cols + (tile.col - left)].append(element);
  });
  board.replaceChildren(...squares);
  if (wasAt) {
    addLeavingSquares(old);
    slideSquares(wasAt);
  }

  const slots = emptyElements(RACK_SLOTS, 'slot');
  slots.forEach((slot, i) => {
    slot.dataset.slot = i;
  });
  for (const tile of rackTiles(game)) slots[tile.slot].append(tileElement(tile, validTiles));
  rack.replaceChildren(...slots);
}

// The place a square or slot element stands for.
function placeOf(element) {
  if (element.classList.contains('slot')) return { slot: Number(element.dataset.slot) };
  return { row: Number(element.dataset.row), col: Number(element.dataset.col) };
}

// Move a tile & redraw.  If the place is taken, the tile stays where it was.
function moveTo(id, element) {
  moveTile(game, id, placeOf(element));
  render();
}

function startPress(event) {
  const element = event.target.closest('.tile');
  if (!element || event.button !== 0 || press) return;
  event.preventDefault();
  element.setPointerCapture(event.pointerId);
  press = { id: Number(element.dataset.id), element, x: event.clientX, y: event.clientY, moved: false };
}

function continuePress(event) {
  if (!press) return;
  const dx = event.clientX - press.x;
  const dy = event.clientY - press.y;
  if (!press.moved) {
    if (!isDrag(dx, dy)) return;
    press.moved = true;
    selected = null;
    press.element.classList.remove('selected');
    press.element.classList.add('dragging');
  }
  press.element.style.transform = `translate(${dx}px, ${dy}px)`;
  highlightDropTarget(press.element);
}

// Return the space nearest the center of a dragged tile, so the tile drops on
// the correct one, wherever it was grabbed.  Return null if the center is
// outside the playable areas.
function dropTarget(element) {
  const tile = element.getBoundingClientRect();
  const x = tile.left + tile.width / 2;
  const y = tile.top + tile.height / 2;
  const area = [board, rack].find((container) => isInside(x, y, container.getBoundingClientRect()));
  if (!area) return null;
  const places = [...area.children].filter((place) => !place.classList.contains('leaving'));
  const boxes = places.map((place) => place.getBoundingClientRect());
  return places[nearestBox(x, y, area.getBoundingClientRect(), boxes)] ?? null;
}

// Highlight the space onto which a dragged tile would drop, but only if it's
// empty (dropping onto an occupied space doesn't move the tile).
function highlightDropTarget(element) {
  const target = dropTarget(element);
  const emptySpace = target && !target.querySelector('.tile') ? target : null;
  if (emptySpace === dropHighlight) return;
  dropHighlight?.classList.remove('drop-target');
  for (const square of board.querySelectorAll('.drop-line')) {
    square.classList.remove('drop-line');
  }
  emptySpace?.classList.add('drop-target');
  if (emptySpace?.classList.contains('square')) markDropLines(emptySpace);
  dropHighlight = emptySpace;
}

// Tint the row & col of a board square, so they show around my fat fingers.
function markDropLines(square) {
  const { row, col } = square.dataset;
  for (const line of board.querySelectorAll(`[data-row="${row}"], [data-col="${col}"]`)) {
    line.classList.add('drop-line');
  }
}

// If the press never became a drag, it's a tap.  Otherwise, drop the tile on
// the space under (or nearest) its center.
function endPress() {
  if (!press) return;
  const { id, element, moved } = press;
  press = null;
  if (!moved) {
    applyTap({ tile: id });
    return;
  }
  const target = dropTarget(element);
  if (target) {
    moveTo(id, target);
  } else {
    render();
  }
}

// Carry out a tap as decided by `tap` in input.js, then redraw.
function applyTap(tapped) {
  const result = tap(selected, tapped);
  selected = result.selected;
  if (result.move) moveTile(game, result.move.id, result.move.place);
  render();
}

// Work out what a click/tap landed on, besides a tile or button.  Tiles are
// handled by the press code, and buttons have their own handlers.
function tapPlace(event) {
  if (event.target.closest('.tile, button')) return;
  const place = event.target.closest('.square:not(.leaving), .slot');
  applyTap(place ? { place: placeOf(place) } : {});
}

function cancelPress() {
  if (!press) return;
  press = null;
  render();
}

function newGame() {
  selected = null;
  game = startGame(generatePuzzle(solvableWords));
  render();
}

function clearBoard() {
  selected = null;
  returnAllToRack(game);
  render();
}

// Load the validation list after the game has started, so the game can start
// without waiting for it.  Valid words light up once it loads.
async function loadValidWords() {
  try {
    validWords = new Set(await loadWords(VALID_FILE));
  } catch (error) {
    validWordsFailed = true;
    status.textContent = 'Sorry, words can\u2019t be checked, because the word list didn\u2019t load.  Try reloading the page.';
    throw error;
  }
  render();
}

async function start() {
  const validLoad = loadValidWords();
  try {
    solvableWords = await loadWords(SOLVABLE_FILE);
  } catch (error) {
    status.textContent = 'Sorry, the word list didn’t load.  Try reloading the page.';
    throw error;
  }
  if (!validWordsFailed) status.textContent = '';
  for (const button of [newGameButton, clearButton]) button.disabled = false;
  newGameButton.addEventListener('click', newGame);
  clearButton.addEventListener('click', clearBoard);
  document.addEventListener('pointerdown', startPress);
  document.addEventListener('pointermove', continuePress);
  document.addEventListener('pointerup', endPress);
  document.addEventListener('pointercancel', cancelPress);
  document.addEventListener('click', tapPlace);
  newGame();
  await validLoad;
}

start();
