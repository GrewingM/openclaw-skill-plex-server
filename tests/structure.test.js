'use strict';
// Layout checks: every script stays small enough to be read in full, and loading a module does
// nothing by itself (no files written, no child processes, console untouched).
const test = require('node:test');
const assert = require('node:assert');
const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SCRIPTS = path.join(__dirname, '..', 'scripts');
const LIB = path.join(SCRIPTS, 'lib');
const SPY = path.join(__dirname, 'helpers', 'spy-child.js');
const MAX_BYTES = 10 * 1024;

function jsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return jsFiles(p);
    return e.name.endsWith('.js') ? [p] : [];
  });
}

test('every .js file under scripts/ is below 10 KB', () => {
  const files = jsFiles(SCRIPTS);
  assert.ok(files.length > 4, 'scripts/ and scripts/lib/ hold the CLI modules');
  const tooBig = files
    .map(f => ({ file: path.relative(SCRIPTS, f), bytes: fs.statSync(f).size }))
    .filter(f => f.bytes >= MAX_BYTES);
  assert.deepStrictEqual(tooBig, []);
});

test('requiring each lib module (and the entry point) has no side effects', () => {
  const modules = [...jsFiles(LIB), path.join(SCRIPTS, 'shield-cli.js')];
  assert.ok(modules.length > 1);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'plex-require-home-'));
  const spyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plex-require-spy-'));
  const spyFile = path.join(spyDir, 'spy.jsonl');
  try {
    // Each module is loaded in a fresh process with child_process replaced by the recorder.
    for (const mod of modules) {
      const code = 'const log = console.log, error = console.error;'
        + `require(${JSON.stringify(mod)});`
        + 'if (console.log !== log || console.error !== error) { process.exitCode = 3; }';
      const env = { ...process.env, HOME: home, USERPROFILE: home, SPY_FILE: spyFile };
      delete env.PLEX_TOKEN;
      const r = spawnSync(process.execPath, ['--require', SPY, '-e', code],
        { cwd: home, env, encoding: 'utf8', input: '' });
      const name = path.relative(SCRIPTS, mod);
      assert.strictEqual(r.status, 0, `${name}: exit ${r.status}, ${r.stderr}`);
      assert.strictEqual(r.stdout, '', `${name} printed on require`);
      assert.strictEqual(r.stderr, '', `${name} printed on require`);
      assert.ok(!fs.existsSync(spyFile), `${name} started a child process on require`);
      assert.deepStrictEqual(fs.readdirSync(home), [], `${name} wrote files on require`);
    }
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(spyDir, { recursive: true, force: true });
  }
});
