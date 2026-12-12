import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  getCurrentWordPrefix,
  suggestWords,
  applyWordSuggestion,
} from '../src/board/wordPredictor.js';
import {
  RowColScanner,
  buildSpellingRows,
} from '../src/board/rowColScanner.js';

const wordListPath = path.resolve('src', 'renderer', 'assets', 'common-words-1000.json');
const wordList = JSON.parse(fs.readFileSync(wordListPath, 'utf8'));

test('common-words-1000.json contains >= 1,000 unique offline words including AAC terms', () => {
  assert.ok(Array.isArray(wordList));
  assert.ok(wordList.length >= 1000, `Expected >= 1000 words, got ${wordList.length}`);
  const unique = new Set(wordList.map((w) => w.toLowerCase()));
  assert.equal(unique.size, wordList.length, 'Word list should not contain duplicates');

  for (const required of ['water', 'please', 'thank', 'help', 'pain', 'thirsty', 'medicine']) {
    assert.ok(unique.has(required), `Missing required everyday word: ${required}`);
  }
});

test('wordPredictor extracts trailing prefix, suggests matching words, and applies capitalization', () => {
  assert.deepEqual(getCurrentWordPrefix('I want wa'), { beforePrefix: 'I want ', prefix: 'wa' });
  assert.deepEqual(getCurrentWordPrefix('Hello '), { beforePrefix: 'Hello ', prefix: '' });

  const starters = suggestWords('', wordList, 5);
  assert.equal(starters.length, 5);
  assert.equal(starters[0], 'I');

  const watSuggestions = suggestWords('I want wat', wordList, 5);
  assert.ok(watSuggestions.includes('water'));
  assert.ok(watSuggestions.every((w) => w.toLowerCase().startsWith('wat')));

  assert.equal(applyWordSuggestion('th', 'thank'), 'Thank ');
  assert.equal(applyWordSuggestion('I want wat', 'water'), 'I want water ');
  assert.equal(applyWordSuggestion('i', 'I'), 'I ');
});

test('RowColScanner scans rows, locks row -> scans columns, picks exact cell, and auto-escapes', () => {
  const rows = buildSpellingRows(['water', 'wait', 'warm']);
  const scanner = new RowColScanner(rows, { maxColLoops: 2 });

  // Initially in row phase at row 0 (suggestions)
  assert.equal(scanner.getState().phase, 'row');
  assert.equal(scanner.getState().rowIndex, 0);

  // Advance to row 1 (A..G)
  scanner.advance();
  assert.equal(scanner.getState().rowIndex, 1);

  // Long blink locks row 1 -> enters column phase at col 0 ('A')
  const enter = scanner.select();
  assert.equal(enter.action, 'enter_row');
  assert.equal(scanner.getState().phase, 'col');
  assert.equal(scanner.getState().colIndex, 0);

  // Advance twice -> col 2 ('C')
  scanner.advance();
  scanner.advance();
  assert.equal(scanner.getState().colIndex, 2);

  // Long blink picks 'C' and returns to row phase
  const pick = scanner.select();
  assert.equal(pick.action, 'pick_cell');
  assert.equal(pick.cell.value, 'C');
  assert.equal(scanner.getState().phase, 'row');

  // Auto-escape test: enter row 4 (V..Z = 5 items), loop 2 full passes without selecting -> exits to row phase
  scanner.rowIndex = 4;
  scanner.select();
  assert.equal(scanner.getState().phase, 'col');
  for (let i = 0; i < 10; i += 1) scanner.advance();
  assert.equal(scanner.getState().phase, 'row');
});

test('RowColScanner skips empty suggestion row automatically', () => {
  const rows = buildSpellingRows([]); // Row 0 is empty
  const scanner = new RowColScanner(rows);
  assert.equal(scanner.getState().rowIndex, 1, 'Should skip empty row 0 on init');
});
