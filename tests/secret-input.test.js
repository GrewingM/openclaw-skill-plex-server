'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { PassThrough } = require('stream');
const { resolveSecret, SecretInputError, envWithout } = require('../scripts/secret-input');

const pipe = (text) => { const s = new PassThrough(); s.end(text); return s; };
const base = { envName: 'X_SECRET', promptText: 'p: ', missingHelp: 'set X_SECRET' };

test('environment variable wins over stdin', async () => {
  const r = await resolveSecret({ ...base, env: { X_SECRET: 'from-env' }, useStdin: true, input: pipe('from-stdin\n') });
  assert.deepStrictEqual(r, { value: 'from-env', source: 'env' });
});

test('empty environment variable counts as unset', async () => {
  const r = await resolveSecret({ ...base, env: { X_SECRET: '' }, useStdin: true, input: pipe('s\n') });
  assert.strictEqual(r.source, 'stdin');
});

test('stdin is read only with the explicit flag, first line, CRLF removed', async () => {
  const r = await resolveSecret({ ...base, env: {}, useStdin: true, input: pipe('abc def\r\nsecond\r\n') });
  assert.deepStrictEqual(r, { value: 'abc def', source: 'stdin' });
});

test('empty stdin is an error', async () => {
  await assert.rejects(resolveSecret({ ...base, env: {}, useStdin: true, input: pipe('') }), SecretInputError);
});

test('no env, no flag, no TTY: fails fast with the help text and does not read stdin', async () => {
  const input = pipe('should-not-be-read\n');
  await assert.rejects(resolveSecret({ ...base, env: {}, useStdin: false, input }),
    (e) => e instanceof SecretInputError && e.message === 'set X_SECRET');
});

test('envWithout drops only the named variables', () => {
  assert.deepStrictEqual(envWithout(['A'], { A: '1', B: '2' }), { B: '2' });
});
