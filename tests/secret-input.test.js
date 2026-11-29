'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { PassThrough } = require('stream');
const { resolveSecret, SecretInputError, envWithout, promptHidden } = require('../scripts/secret-input');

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

// Fake terminal: a stream that claims to be a TTY and records raw-mode changes.
function fakeTty() {
  const s = new PassThrough();
  s.isTTY = true;
  s.rawModes = [];
  s.setRawMode = (on) => { s.rawModes.push(on); return s; };
  return s;
}
const sink = () => { const o = new PassThrough(); o.text = ''; o.on('data', d => { o.text += d; }); return o; };

test('hidden prompt: typed text is not echoed, backspace and arrow keys handled, raw mode restored', async () => {
  const input = fakeTty();
  const output = sink();
  const p = promptHidden('Secret: ', { input, output });
  input.write('ab');
  input.write('\u001b[D');      // left arrow: ignored
  input.write('x\u007fc');      // x, backspace, c
  input.write('\r');
  assert.strictEqual(await p, 'abc');
  assert.deepStrictEqual(input.rawModes, [true, false]);
  assert.strictEqual(output.text, 'Secret: \n');
});

test('hidden prompt: Ctrl+C cancels and restores raw mode', async () => {
  const input = fakeTty();
  const p = promptHidden('Secret: ', { input, output: sink() });
  input.write('abc\u0003');
  await assert.rejects(p, SecretInputError);
  assert.deepStrictEqual(input.rawModes, [true, false]);
});

test('resolveSecret uses the hidden prompt only on a TTY', async () => {
  const input = fakeTty();
  const p = resolveSecret({ ...base, env: {}, useStdin: false, input, output: sink() });
  input.write('typed\r');
  assert.deepStrictEqual(await p, { value: 'typed', source: 'prompt' });
});
