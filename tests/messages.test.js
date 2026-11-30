'use strict';
// The entry point's error messages moved to scripts/lib/messages.js: same text as before.
const test = require('node:test');
const assert = require('node:assert');
const messages = require('../scripts/lib/messages');

test('messages keep their exact wording', () => {
  assert.strictEqual(messages.noToken('HELP.'), 'Error: HELP. Then run: node shield-cli.js setup');
  assert.strictEqual(messages.badTokenShape('PLEX_TOKEN'),
    'Error: the Plex token (PLEX_TOKEN or config.json) does not look like a Plex token '
    + '(8-512 letters, digits, ".", "_", "~" or "-"). Nothing was sent.');
  assert.strictEqual(messages.error('boom'), 'Error: boom');
});
