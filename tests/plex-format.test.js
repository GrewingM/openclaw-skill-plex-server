'use strict';
// Unit tests for the `format` text (plex-format.js).
const test = require('node:test');
const assert = require('node:assert');
const { formatResults, LANGS } = require('../scripts/plex-format');

const sample = {
  query: 'Dune',
  results: [
    { title: 'Dune', year: 2021, type: 'movie', source: 'local', libraryTitle: 'Film', viewCount: 2,
      subtitleLanguages: [{ displayTitle: 'Espa&#241;ol' }, { displayTitle: 'Espa&#241;ol' }] },
    { title: 'Dune: Part Two', year: 2024, type: 'movie', source: 'streaming' }
  ]
};

test('Italian stays the default, with correct plurals', () => {
  const out = formatResults(sample);
  assert.match(out, /2 risultati trovati/);
  assert.ok(!/risultatoi|trovatoi/.test(out), 'old plural bug');
  assert.match(out, /Visto 2 volte/);
  assert.match(out, /Disponibile in streaming/);
  assert.match(formatResults({ query: 'x', results: [] }), /nessun risultato trovato/);
  assert.match(formatResults({ query: 'x', results: [sample.results[0]] }), /1 risultato trovato/);
});

test('English labels with --lang en', () => {
  const out = formatResults(sample, 'en');
  assert.match(out, /2 results found/);
  assert.match(out, /Watched 2 times/);
  assert.match(out, /Available to stream/);
  assert.ok(!/Visto|Sottotitoli|risultat/.test(out), 'Italian left in English output');
  assert.match(formatResults({ query: 'x', results: [] }, 'en'), /no results found/);
});

test('subtitle titles decode numeric references and are de-duplicated', () => {
  const out = formatResults(sample, 'en');
  assert.match(out, /Subtitles:\*\* Español\n/);
});

test('only Italian and English exist', () => {
  assert.deepStrictEqual(LANGS.sort(), ['en', 'it']);
});
