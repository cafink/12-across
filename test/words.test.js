import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MIN_WORD_LENGTH, TILE_COUNT } from '../site/js/rules.js';
import { SOLVABLE_FILE, VALID_FILE } from '../site/js/word-files.js';
import { NOTICE_FILE, buildWordLists, removeOtherVersions } from '../tools/build-words.js';

const root = fileURLToPath(new URL('..', import.meta.url));

function readList(name) {
  return readFileSync(`${root}site/words/${name}`, 'utf8').trimEnd().split('\n');
}

function readHandKept(name) {
  return readFileSync(`${root}data/${name}`, 'utf8')
    .split('\n')
    .filter((line) => line !== '' && !line.startsWith('#'));
}

const solvable = readList(SOLVABLE_FILE);
const valid = readList(VALID_FILE);
const solvableSet = new Set(solvable);
const validSet = new Set(valid);

// An allowed word using lowercase letters, from the shortest that comports with
// the rules to one that uses every tile.
const WORD = new RegExp(`^[a-z]{${MIN_WORD_LENGTH},${TILE_COUNT}}$`);

for (const [name, words] of [['solvability', solvable], ['validation', valid]]) {
  test(`the ${name} list contains only lowercase words of ${MIN_WORD_LENGTH} to ${TILE_COUNT} letters`, () => {
    assert.deepEqual(words.filter((word) => !WORD.test(word)), []);
  });

  test(`the ${name} list is sorted with no duplicates`, () => {
    assert.deepEqual(words, [...new Set(words)].sort());
  });
}

test('every solvability word is a validation word', () => {
  assert.deepEqual(solvable.filter((word) => !validSet.has(word)), []);
});

test('the committed lists match what the build produces', () => {
  const built = buildWordLists(root);
  assert.deepEqual(solvable, built.solvable);
  assert.deepEqual(valid, built.valid);
});

test('excluded words are kept off the solvability list but stay playable', () => {
  const excluded = readHandKept('solver-exclusions.txt');
  assert.deepEqual(excluded.filter((word) => solvableSet.has(word)), []);
  assert.deepEqual(excluded.filter((word) => !validSet.has(word)), []);
});

test('extra words are valid', () => {
  assert.deepEqual(readHandKept('extras.txt').filter((word) => !validSet.has(word)), []);
});

test('everyday words are on the solvability list', () => {
  const words = ['start', 'because', 'fever', 'scratch', 'cocktail', 'analysis', 'button'];
  assert.deepEqual(words.filter((word) => !solvableSet.has(word)), []);
});

test('modern and unusual words are valid', () => {
  const words = ['blog', 'inbox', 'malware', 'zen', 'app', 'aalii', 'zax'];
  assert.deepEqual(words.filter((word) => !validSet.has(word)), []);
});

test('the SCOWL notice is published unchanged', () => {
  const source = readFileSync(`${root}data/sources/scowl/Copyright`);
  const published = readFileSync(`${root}site/words/${NOTICE_FILE}`);
  assert.ok(source.equals(published));
});

test('building removes the lists of other versions, and nothing else', () => {
  const dir = mkdtempSync(join(tmpdir(), 'words-'));
  try {
    const kept = [SOLVABLE_FILE, VALID_FILE, NOTICE_FILE, 'notes.txt'].sort();
    for (const name of [...kept, 'solvable-v0.txt', 'valid-v0.txt']) writeFileSync(join(dir, name), '');
    removeOtherVersions(dir);
    assert.deepEqual(readdirSync(dir).sort(), kept);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
