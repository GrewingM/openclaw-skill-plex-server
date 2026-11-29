'use strict';
// The docs must not show the token as a command-line argument again.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DOCS = ['SKILL.md', 'README.md'];
const FORBIDDEN = [
  /<plex_token>/i,
  /YOUR_PLEX_TOKEN/,
  /shield-cli\.js (discover|setup|configure) +(?!--)[^\s`#]/, // any positional argument
  /X-Plex-Token=\$\{?/,                                      // token interpolated into a URL
  /curl\b/
];

for (const doc of DOCS) {
  test(`${doc} has no secret-bearing command examples`, () => {
    const lines = fs.readFileSync(path.join(ROOT, doc), 'utf8').split('\n');
    const hits = [];
    lines.forEach((line, i) => {
      if (/Upgrading from 1\.0\.x|no longer/.test(line)) return; // the migration note names the old syntax on purpose
      for (const re of FORBIDDEN) if (re.test(line)) hits.push(`${doc}:${i + 1}: ${line.trim()}`);
    });
    assert.deepStrictEqual(hits, []);
  });
}
