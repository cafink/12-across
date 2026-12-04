// Loading the word lists, and what happens when one doesn't load.

import { after, afterEach, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { SOLVABLE_FILE, VALID_FILE } from '../../site/js/word-files.js';
import { TILE_COUNT } from '../../site/js/rules.js';
import { openBrowser, waitFor } from './browser.js';

let page;

before(async () => {
  page = await openBrowser();
  await page.send('Network.enable');
});

afterEach(() => page.send('Network.setBlockedURLs', { urls: [] }));

after(() => page.close());

const status = () => page.evaluate(`document.querySelector('#status').textContent`);
const newGameDisabled = () => page.evaluate(`document.querySelector('#new-game').disabled`);

// Open the page w/ the given word lists failing to load.
async function openWithout(files) {
  await page.send('Network.setBlockedURLs', { urls: files.map((file) => `*${file}`) });
  await page.open();
}

test('once both lists load, the status line clears and a game is dealt', async () => {
  await openWithout([]);
  await waitFor(async () => (await status()) === '', 'the status line to clear');
  assert.deepEqual(await page.count(), { board: 0, rack: TILE_COUNT });
  assert.equal(await newGameDisabled(), false);
});

test('without the list for checking words, a game is still dealt, with a lasting error', async () => {
  await openWithout([VALID_FILE]);
  await waitFor(async () => (await status()).startsWith('Sorry, words can'), 'the error');
  await waitFor(async () => (await page.count()).rack === TILE_COUNT, 'a game');
  assert.ok((await status()).startsWith('Sorry, words can'), 'the error was cleared');
  assert.equal(await newGameDisabled(), false);
});

test('without the list for dealing games, there is no game, and New Game is disabled', async () => {
  await openWithout([SOLVABLE_FILE]);
  await waitFor(async () => (await status()).startsWith('Sorry, the word list'), 'the error');
  assert.equal((await page.count()).rack, 0);
  assert.equal(await newGameDisabled(), true);
});

test('without either list, there is an error, and New Game is disabled', async () => {
  await openWithout([SOLVABLE_FILE, VALID_FILE]);
  await waitFor(async () => (await status()).startsWith('Sorry'), 'an error');
  assert.equal(await newGameDisabled(), true);
});

test('the board does not move when the loading message clears', async () => {
  await page.send('Network.emulateNetworkConditions', { offline: false, latency: 300, downloadThroughput: -1, uploadThroughput: -1 });
  try {
    await page.open();
    const loading = await waitFor(() => page.evaluate(`(() => {
      const styled = getComputedStyle(document.querySelector('.notices')).minHeight !== '0px';
      const loading = document.querySelector('#status').textContent === 'Loading words…';
      return styled && loading && { top: document.querySelector('#board').getBoundingClientRect().top };
    })()`), 'the loading message, with the page styled');
    await waitFor(async () => (await status()) === '', 'the status line to clear');
    assert.equal((await page.box('#board')).top, loading.top);
  } finally {
    await page.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  }
});
