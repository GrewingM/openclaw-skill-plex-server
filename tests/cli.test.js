'use strict';
// End-to-end checks that the Plex token never reaches argv, URLs, output or child processes.
// Everything runs against a local mock server; no Plex account or network access is needed.
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startMock } = require('./helpers/mock-plex');

const ROOT = path.join(__dirname, '..');
const RUN = path.join(__dirname, 'helpers', 'run-cli.js');
const SPY = path.join(__dirname, 'helpers', 'spy-child.js');
const SENTINEL = 'SENTINELtok3nZQ9x7';
const OTHER = 'OTHERtok3nFromEnv';
// The spy reports only which of these test values appear in a child's environment.
const SPY_FORBIDDEN = JSON.stringify([SENTINEL, OTHER]);

let mock;
let home;
test.before(async () => { mock = await startMock(); });
test.after(async () => { await mock.close(); });
test.beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'plex-test-'));
  mock.requests.length = 0;
});
// Temporary homes hold config.json files with test tokens: remove them.
test.afterEach(() => { fs.rmSync(home, { recursive: true, force: true }); });

// Run the CLI with a temporary home directory, the child_process spy and optional stdin.
function run(args, { env = {}, stdin = null, resources = `${mock.base}/api/resources` } = {}) {
  const spyFile = path.join(home, 'spy.jsonl');
  const childEnv = { ...process.env, HOME: home, USERPROFILE: home, SPY_FILE: spyFile, SPY_FORBIDDEN, ...env };
  delete childEnv.PLEX_TOKEN;
  if (env.PLEX_TOKEN) childEnv.PLEX_TOKEN = env.PLEX_TOKEN;
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['--require', SPY, RUN, resources, ...args],
      { env: childEnv, cwd: ROOT });
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', d => { stdout += d; });
    p.stderr.on('data', d => { stderr += d; });
    if (stdin !== null) p.stdin.end(stdin); else p.stdin.end();
    p.on('close', (code) => {
      const spawned = fs.existsSync(spyFile)
        ? fs.readFileSync(spyFile, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
      resolve({ code, stdout, stderr, spawned });
    });
  });
}

function assertNoLeak(r, token = SENTINEL) {
  assert.ok(JSON.parse(SPY_FORBIDDEN).includes(token), 'the spy must know this token');
  assert.ok(!r.stdout.includes(token), 'token in stdout');
  assert.ok(!r.stderr.includes(token), 'token in stderr');
  for (const c of r.spawned) {
    assert.notStrictEqual(c.cmd, 'curl', 'curl must not be used');
    assert.ok(!c.args.some(a => String(a).includes(token)), `token in argv of ${c.cmd}`);
    assert.ok(!c.hasTokenVar, `PLEX_TOKEN inherited by ${c.cmd}`);
    assert.ok(!c.sentinelsInEnv.includes(token), `token in env of ${c.cmd}`);
  }
  for (const req of mock.requests) assert.ok(!req.url.includes(token), `token in URL ${req.url}`);
}

test('legacy positional token is refused and never echoed', async () => {
  for (const args of [['discover', SENTINEL], ['setup', SENTINEL, '0'], ['configure', '10.0.0.5', SENTINEL]]) {
    const r = await run(args);
    assert.strictEqual(r.code, 2, args.join(' '));
    assert.match(r.stdout, /Positional arguments are no longer accepted/);
    assertNoLeak(r);
    assert.strictEqual(mock.requests.length, 0);
  }
});

test('token-like flags are refused without echoing the value', async () => {
  const r = await run(['setup', `--plex-token=${SENTINEL}`]);
  assert.strictEqual(r.code, 2);
  assert.match(r.stdout, /Token options are not supported/);
  assert.ok(!r.stdout.includes('--plex-token'), 'the typed flag name is not repeated');
  assertNoLeak(r);
});

test('--token-stdin=VALUE is refused (exact flag only) and the value is not echoed', async () => {
  for (const cmd of ['discover', 'setup']) {
    const r = await run([cmd, `--token-stdin=${SENTINEL}`], { stdin: 'otherTok\n' });
    assert.strictEqual(r.code, 2, cmd);
    assert.match(r.stdout, /--token-stdin takes no value/);
    assertNoLeak(r);
  }
  assert.strictEqual(mock.requests.length, 0);
  assert.ok(!fs.existsSync(path.join(home, '.openclaw', 'shield', 'config.json')));
});

test('a blank PLEX_TOKEN at runtime counts as unset', async () => {
  // nothing stored: the usual not-configured error
  let r = await run(['plex-status'], { env: { PLEX_TOKEN: '   ' } });
  assert.strictEqual(r.code, 1);
  assert.match(r.stderr, /PLEX_TOKEN/);
  assert.strictEqual(mock.requests.length, 0);
  // stored token: a blank variable falls back to it
  r = await run(['configure', '--shield-ip', '127.0.0.1', '--plex-url', mock.base, '--token-stdin'],
    { stdin: SENTINEL });
  assert.strictEqual(r.code, 0, r.stdout + r.stderr);
  r = await run(['plex-status'], { env: { PLEX_TOKEN: ' \t ' } });
  assert.strictEqual(r.code, 0, r.stderr);
  assert.deepStrictEqual(mock.requests.map(q => q.token), [SENTINEL]);
  assertNoLeak(r);
});

test('no env, no --token-stdin, no terminal: fails fast with guidance', async () => {
  const r = await run(['discover']);
  assert.strictEqual(r.code, 2);
  assert.match(r.stdout, /PLEX_TOKEN/);
  assert.strictEqual(mock.requests.length, 0);
});

test('discover with PLEX_TOKEN sends it only in the X-Plex-Token header', async () => {
  const r = await run(['discover'], { env: { PLEX_TOKEN: SENTINEL } });
  assert.strictEqual(r.code, 0, r.stderr);
  assert.strictEqual(JSON.parse(r.stdout).count, 2);
  assert.strictEqual(mock.requests.length, 1);
  assert.strictEqual(mock.requests[0].token, SENTINEL);
  assertNoLeak(r);
});

test('setup --token-stdin reads the first line and strips CRLF', async () => {
  const r = await run(['setup', '--server', '0', '--token-stdin'], { stdin: `${SENTINEL}\r\n` });
  assert.strictEqual(r.code, 0, r.stdout + r.stderr);
  assert.strictEqual(mock.requests[0].token, SENTINEL);
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.plex_token, '***');
  // the chosen server's own local HTTPS connection, never another device's, and no ADB target
  assert.strictEqual(out.plex_url, 'https://127-0-0-1.abc123.plex.direct:32400');
  assert.strictEqual(out.shield_ip, null);
  assertNoLeak(r);
});

test('runtime commands use the stored token, env overrides it, adb never sees it', async () => {
  // configure points the server at the mock
  let r = await run(['configure', '--shield-ip', '127.0.0.1', '--plex-url', mock.base, '--token-stdin'],
    { stdin: SENTINEL });
  assert.strictEqual(r.code, 0, r.stdout + r.stderr);
  assertNoLeak(r);

  mock.requests.length = 0;
  r = await run(['plex-status']);
  assert.strictEqual(r.code, 0, r.stderr);
  assert.strictEqual(JSON.parse(r.stdout).friendlyName, 'Test Server');
  assert.deepStrictEqual(mock.requests.map(q => q.token), [SENTINEL]);
  assertNoLeak(r);

  const other = 'OTHERtok3nFromEnv';
  mock.requests.length = 0;
  r = await run(['health'], { env: { PLEX_TOKEN: other } });
  assert.strictEqual(r.code, 0, r.stderr);
  assert.ok(mock.requests.length >= 2);
  assert.ok(mock.requests.every(q => q.token === other));
  assert.ok(r.spawned.some(c => c.cmd === 'adb'), 'health should call adb');
  assertNoLeak(r, other);
  assertNoLeak(r, SENTINEL);
});

test('unreachable server does not leak the token in errors', async () => {
  let r = await run(['configure', '--shield-ip', '127.0.0.1', '--plex-url', 'http://127.0.0.1:9', '--token-stdin'],
    { stdin: SENTINEL });
  assert.strictEqual(r.code, 0);
  r = await run(['plex-status']);
  assertNoLeak(r);
});

// A server that records every request and answers each one with `handler`.
function recordingServer(handler) {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push({ url: req.url, token: req.headers['x-plex-token'] || null });
    handler(req, res);
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
    base: `http://127.0.0.1:${server.address().port}`, requests, close: () => new Promise(r => server.close(r))
  })));
}

test('redirects are refused, so the token never reaches a second origin', async () => {
  const target = await recordingServer((req, res) => res.end('should never be reached'));
  const redirector = await recordingServer((req, res) => {
    res.writeHead(302, { Location: `${target.base}${req.url}` });
    res.end();
  });
  try {
    // plex.tv discovery
    let r = await run(['discover'], { env: { PLEX_TOKEN: SENTINEL }, resources: `${redirector.base}/api/resources` });
    assert.notStrictEqual(r.code, 0);
    assert.match(r.stdout, /redirect/i);
    assertNoLeak(r);
    // runtime requests to the configured server
    r = await run(['configure', '--shield-ip', '127.0.0.1', '--plex-url', redirector.base, '--token-stdin'],
      { stdin: SENTINEL });
    assert.strictEqual(r.code, 0, r.stdout + r.stderr);
    r = await run(['plex-status']);
    assertNoLeak(r);
    assert.ok(redirector.requests.length >= 2, 'the redirecting server was asked');
    assert.strictEqual(target.requests.length, 0, 'the redirect target must receive nothing');
  } finally {
    await redirector.close();
    await target.close();
  }
});

test('an option value that is missing or looks like another option is refused without echoing it', async () => {
  const configFile = path.join(home, '.openclaw', 'shield', 'config.json');
  for (const args of [
    ['configure', '--shield-ip', '1', '--plex-url', `--plex-token=${SENTINEL}`],
    ['configure', '--shield-ip', '1', '--plex-url'],
    ['setup', '--server', `-${SENTINEL}`]
  ]) {
    const r = await run(args, { env: { PLEX_TOKEN: 'unusedEnvToken' } });
    assert.strictEqual(r.code, 2, args.join(' '));
    assert.match(r.stdout, /needs a value/);
    assertNoLeak(r);
    assert.ok(!fs.existsSync(configFile), 'no config may be written');
  }
  assert.strictEqual(mock.requests.length, 0);
});

test('a --plex-url carrying a token (or anything beyond host:port) is refused before anything happens', async () => {
  const configFile = path.join(home, '.openclaw', 'shield', 'config.json');
  const bad = [
    `http://host/?X-Plex-Token=${SENTINEL}`,
    `http://user:${SENTINEL}@host:32400`,
    `http://host:32400/${SENTINEL}`,
    `http://host#${SENTINEL}`,
    `ftp://host-${SENTINEL}`,
    `http://host:99999`
  ];
  for (const url of bad) {
    for (const args of [['configure', '--plex-url', url, '--token-stdin'],
      ['configure', '--shield-ip', '127.0.0.1', `--plex-url=${url}`, '--token-stdin']]) {
      const r = await run(args, { stdin: 'tokenFromStdin\n' });
      assert.strictEqual(r.code, 2, args.join(' '));
      assert.match(r.stdout, /--plex-url must be http\(s\):\/\/host\[:port\]/);
      assertNoLeak(r);
      assert.ok(!r.stdout.includes('tokenFromStdin'));
      assert.ok(!fs.existsSync(configFile), 'no config may be written');
    }
  }
  assert.strictEqual(mock.requests.length, 0, 'no request may be made');
});

test('--shield-ip and --server are shape-checked with fixed messages', async () => {
  const configFile = path.join(home, '.openclaw', 'shield', 'config.json');
  for (const [args, msg] of [
    [['configure', '--shield-ip', `${SENTINEL}/x`], /--shield-ip must be an IPv4 address or a hostname/],
    [['configure', '--shield-ip', '300.1.1.1'], /--shield-ip must be/],
    [['setup', '--server', `1${SENTINEL}`], /--server must be a server index/],
    [['setup', `--bogus${SENTINEL}`], /Unknown option\. Run without arguments for usage\./],
    [['setup', `--x-token${SENTINEL}`], /Token options are not supported/]
  ]) {
    const r = await run(args, { env: { PLEX_TOKEN: 'envTok' } });
    assert.strictEqual(r.code, 2, args.join(' '));
    assert.match(r.stdout, msg);
    assertNoLeak(r);
    assert.ok(!r.stdout.includes('--bogus') && !r.stdout.includes('--x-token'), 'typed names are not repeated');
    assert.ok(!fs.existsSync(configFile));
  }
  assert.strictEqual(mock.requests.length, 0);
});

test('a plex_url in config.json with a path or query is refused at runtime', async () => {
  const dir = path.join(home, '.openclaw', 'shield');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({
    shield_ip: '127.0.0.1', adb_port: 5555, plex_token: SENTINEL, plex_url: `${mock.base}/?X-Plex-Token=${SENTINEL}`
  }));
  const r = await run(['plex-status']);
  assert.strictEqual(r.code, 1);
  assert.match(r.stderr, /plex_url in config\.json must be/);
  assertNoLeak(r);
  assert.strictEqual(mock.requests.length, 0);
});

test('--token-stdin does not wait for EOF: a writer that keeps its pipe open does not deadlock', async () => {
  const childEnv = { ...process.env, HOME: home, USERPROFILE: home, SPY_FILE: path.join(home, 'spy.jsonl') };
  delete childEnv.PLEX_TOKEN;
  const p = spawn(process.execPath, ['--require', SPY, RUN, `${mock.base}/api/resources`, 'discover', '--token-stdin'],
    { env: childEnv, cwd: ROOT });
  let stdout = '';
  p.stdout.on('data', d => { stdout += d; });
  p.stdin.write(`${SENTINEL}\n`); // and never end it
  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { p.kill(); reject(new Error('CLI waited for EOF')); }, 10000);
    p.on('close', (c) => { clearTimeout(timer); resolve(c); });
  });
  p.stdin.destroy();
  assert.strictEqual(code, 0);
  assert.strictEqual(JSON.parse(stdout).count, 2);
  assert.strictEqual(mock.requests[0].token, SENTINEL);
});

test('tokens in server responses are redacted before anything is printed', async () => {
  // discover: plex.tv's device list carries accessToken attributes
  let r = await run(['discover'], { env: { PLEX_TOKEN: SENTINEL } });
  assert.strictEqual(r.code, 0, r.stderr);
  assert.ok(!(r.stdout + r.stderr).includes('SERVERaccessTOKEN99'));
  assertNoLeak(r);
  // updater-status prints the response; the download link carries the token
  r = await run(['configure', '--shield-ip', '127.0.0.1', '--plex-url', mock.base, '--token-stdin'], { stdin: SENTINEL });
  assert.strictEqual(r.code, 0, r.stdout + r.stderr);
  r = await run(['updater-status']);
  assert.strictEqual(r.code, 0, r.stderr);
  assert.match(r.stdout, /X-Plex-Token=\*\*\*/);
  assertNoLeak(r);
  // a server whose error page echoes the request: printed through the "could not parse" path
  const echo = await recordingServer((req, res) => res.end(`bad request, token ${req.headers['x-plex-token']}`));
  try {
    r = await run(['configure', '--shield-ip', '127.0.0.1', '--plex-url', echo.base, '--token-stdin'], { stdin: SENTINEL });
    assert.strictEqual(r.code, 0, r.stdout + r.stderr);
    r = await run(['plex-status']);
    assert.match(r.stdout, /bad request, token \*\*\*/);
    assertNoLeak(r);
  } finally {
    await echo.close();
  }
});

test('tokens that are too short or contain spaces are refused before anything is sent or stored', async () => {
  const configFile = path.join(home, '.openclaw', 'shield', 'config.json');
  for (const [args, opts] of [
    [['discover'], { env: { PLEX_TOKEN: 'abc' } }],
    [['discover', '--token-stdin'], { stdin: 'two words\n' }],
    [['configure', '--shield-ip', '127.0.0.1', '--plex-url', mock.base, '--token-stdin'], { stdin: 'short\n' }]
  ]) {
    const r = await run(args, opts);
    assert.strictEqual(r.code, 2, args.join(' '));
    assert.match(r.stdout, /does not look like a Plex token/);
    assert.ok(!r.stdout.includes('two words') && !/\babc\b/.test(r.stdout) && !r.stdout.includes('short\\n'));
    assert.ok(!fs.existsSync(configFile));
  }
  assert.strictEqual(mock.requests.length, 0);
  // a short token in an older config.json is refused at runtime too
  fs.mkdirSync(path.dirname(configFile), { recursive: true });
  fs.writeFileSync(configFile, JSON.stringify({ shield_ip: '127.0.0.1', adb_port: 5555, plex_token: 'abc', plex_url: mock.base }));
  const r = await run(['plex-status']);
  assert.strictEqual(r.code, 1);
  assert.match(r.stderr, /does not look like a Plex token/);
  assert.strictEqual(mock.requests.length, 0);
});

test('token shape: URL-safe characters only; JWT-style tokens are accepted', async () => {
  for (const bad of ['abc+def/ghi=', 'quote"token1', 'amp&token123', 'ümlauttoken1']) {
    const r = await run(['discover'], { env: { PLEX_TOKEN: bad } });
    assert.strictEqual(r.code, 2, bad);
    assert.match(r.stdout, /does not look like a Plex token/);
    assert.ok(!r.stdout.includes(bad));
  }
  assert.strictEqual(mock.requests.length, 0);
  const jwt = 'eyJhbGciOiJ.eyJzdWIiOi-_x.c2lnbmF0dXJl~1';
  const r = await run(['discover'], { env: { PLEX_TOKEN: jwt } });
  assert.strictEqual(r.code, 0, r.stdout);
  assert.strictEqual(mock.requests[0].token, jwt);
});

test('redactSecrets covers the sent token, token fields and error text', () => {
  const { redactSecrets } = require('../scripts/shield-cli.js');
  const t = 'SENTINELtok3nZQ9x7';
  const out = redactSecrets(`a ${t} <User token="u1secret"/> {"token":"j2secret"} X-Plex-Token: h3secret`, t);
  for (const s of [t, 'u1secret', 'j2secret', 'h3secret']) assert.ok(!out.includes(s), s);
  // "token" inside other words is left alone
  assert.strictEqual(redactSecrets('tokenizer="x"', t), 'tokenizer="x"');
});

test('--plex-url must also be a URL that parses (no malformed IPv6 literals)', async () => {
  for (const url of ['http://[.]', 'http://[:::::]:32400', 'http://[1]']) {
    const r = await run(['configure', '--shield-ip', '127.0.0.1', '--plex-url', url, '--token-stdin'], { stdin: `${SENTINEL}\n` });
    assert.strictEqual(r.code, 2, url);
    assert.match(r.stdout, /--plex-url must be/);
  }
  const ok = await run(['configure', '--shield-ip', '127.0.0.1', '--plex-url', 'http://[::1]:32400', '--token-stdin'], { stdin: `${SENTINEL}\n` });
  assert.strictEqual(ok.code, 0, ok.stdout);
});

test('an argument that contains the token is refused (search query, --shield-ip)', async () => {
  const configFile = path.join(home, '.openclaw', 'shield', 'config.json');
  let r = await run(['configure', '--shield-ip', SENTINEL, '--token-stdin'], { stdin: `${SENTINEL}\n` });
  assert.strictEqual(r.code, 2);
  assert.match(r.stdout, /An argument contains the Plex token/);
  assertNoLeak(r);
  assert.ok(!fs.existsSync(configFile), 'nothing stored');
  r = await run(['configure', '--shield-ip', '127.0.0.1', '--plex-url', mock.base, '--token-stdin'], { stdin: SENTINEL });
  assert.strictEqual(r.code, 0, r.stdout + r.stderr);
  mock.requests.length = 0;
  r = await run(['search', 'movie', `x${SENTINEL}y`]);
  assert.strictEqual(r.code, 2);
  assert.match(r.stderr, /An argument contains the Plex token/);
  assertNoLeak(r);
  assert.strictEqual(mock.requests.length, 0, 'no search request');
});

test('a token that only appears after a response is parsed is still never printed', async () => {
  // JSON \u escapes hide the token from raw-text redaction; JSON.parse turns it back into the token.
  const escaped = '\\u' + SENTINEL.charCodeAt(0).toString(16).padStart(4, '0') + SENTINEL.slice(1);
  const srv = await recordingServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(`{"MediaContainer":{"friendlyName":"${escaped}","version":"1","platform":"x"}}`);
  });
  try {
    let r = await run(['configure', '--shield-ip', '127.0.0.1', '--plex-url', srv.base, '--token-stdin'], { stdin: SENTINEL });
    assert.strictEqual(r.code, 0, r.stdout + r.stderr);
    r = await run(['plex-status']);
    assert.strictEqual(r.code, 0, r.stderr);
    assert.strictEqual(JSON.parse(r.stdout).friendlyName, '***');
    assertNoLeak(r);
  } finally {
    await srv.close();
  }
});

test('buildPlexUrl keeps every request on the configured server', () => {
  const { buildPlexUrl } = require('../scripts/shield-cli.js');
  const base = 'http://10.0.0.5:32400';
  assert.strictEqual(buildPlexUrl(base, '/library/metadata/42'), 'http://10.0.0.5:32400/library/metadata/42');
  for (const ep of ['@evil.example/x', '.evil.example/x', '//evil.example/x', 'library', '/a b', '/a\\b', 42, undefined]) {
    assert.strictEqual(buildPlexUrl(base, ep), null, String(ep));
  }
  // without a port, a leading dot or @ would otherwise change the host
  assert.strictEqual(buildPlexUrl('http://plex', '.evil.example/'), null);
  assert.strictEqual(buildPlexUrl('http://plex', '@evil.example/'), null);
});

test('ratingKey values from a search response cannot steer requests', async () => {
  const r0 = await run(['configure', '--shield-ip', '127.0.0.1', '--plex-url', mock.base, '--token-stdin'], { stdin: SENTINEL });
  assert.strictEqual(r0.code, 0, r0.stdout + r0.stderr);
  mock.requests.length = 0;
  const r = await run(['search', 'crafted']);
  assert.strictEqual(r.code, 0, r.stderr);
  assert.strictEqual(JSON.parse(r.stdout).count, 3);
  const paths = mock.requests.map(q => q.url);
  assert.ok(paths.every(p => p === '/search?query=crafted' || p === '/library/metadata/42'), paths.join(' '));
  assert.ok(paths.includes('/library/metadata/42'), 'a numeric ratingKey is still enriched');
  assertNoLeak(r);
});

test('a whitespace-only plex_token in a legacy config counts as missing', async () => {
  const dir = path.join(home, '.openclaw', 'shield');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({
    shield_ip: '127.0.0.1', adb_port: 5555, plex_token: '   ', plex_url: mock.base
  }));
  let r = await run(['plex-status']);
  assert.strictEqual(r.code, 1);
  assert.match(r.stderr, /No Plex token available/);
  assert.strictEqual(mock.requests.length, 0, 'no request with a blank token');
  // PLEX_TOKEN still works on top of such a config
  r = await run(['plex-status'], { env: { PLEX_TOKEN: SENTINEL } });
  assert.strictEqual(r.code, 0, r.stderr);
  assert.deepStrictEqual(mock.requests.map(q => q.token), [SENTINEL]);
});

test('a legacy plex_url with one trailing slash keeps working', async () => {
  const dir = path.join(home, '.openclaw', 'shield');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({
    shield_ip: '127.0.0.1', adb_port: 5555, plex_token: SENTINEL, plex_url: `${mock.base}/`
  }));
  const r = await run(['plex-status']);
  assert.strictEqual(r.code, 0, r.stderr);
  assert.strictEqual(JSON.parse(r.stdout).friendlyName, 'Test Server');
  assert.deepStrictEqual(mock.requests.map(q => q.url), ['/'], 'no double slash in the request path');
  assertNoLeak(r);
  // anything beyond one trailing slash is still refused
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({
    shield_ip: '127.0.0.1', adb_port: 5555, plex_token: SENTINEL, plex_url: `${mock.base}//`
  }));
  mock.requests.length = 0;
  const bad = await run(['plex-status']);
  assert.strictEqual(bad.code, 1);
  assert.strictEqual(mock.requests.length, 0);
});

test('scan and unknown commands never echo their arguments', async () => {
  let r = await run(['configure', '--shield-ip', '127.0.0.1', '--plex-url', mock.base, '--token-stdin'],
    { stdin: SENTINEL });
  assert.strictEqual(r.code, 0, r.stdout + r.stderr);
  mock.requests.length = 0;
  const typed = 'TYPEDvalueQ8z'; // not the token: the token itself is refused earlier, see above
  r = await run(['scan', `1?X-Plex-Token=${typed}`]);
  assert.strictEqual(r.code, 1);
  assert.match(r.stderr, /section_id must be a number/);
  assert.ok(!(r.stdout + r.stderr).includes(typed));
  assertNoLeak(r);
  r = await run([`cmd-${typed}`]);
  assert.strictEqual(r.code, 1);
  assert.match(r.stderr, /Unknown command\. Run without arguments for usage\./);
  assert.ok(!(r.stdout + r.stderr).includes(typed));
  assertNoLeak(r);
  // the same arguments with the token in them are refused by the token check
  r = await run(['scan', `1?X-Plex-Token=${SENTINEL}`]);
  assert.strictEqual(r.code, 2);
  assertNoLeak(r);
  assert.strictEqual(mock.requests.length, 0);
});

test('discover lists each owned server with its own connections only', async () => {
  const r = await run(['discover'], { env: { PLEX_TOKEN: SENTINEL } });
  assert.strictEqual(r.code, 0, r.stderr);
  const { servers } = JSON.parse(r.stdout);
  assert.deepStrictEqual(servers.map(s => s.name), ['Test Server', 'Second Server']);
  assert.deepStrictEqual(servers[0].connections.map(c => c.address).sort(), ['127.0.0.1', '127.0.0.1', '203.0.113.5']);
  assert.strictEqual(servers[0].localUrl, 'https://127-0-0-1.abc123.plex.direct:32400');
  assert.ok(!r.stdout.includes('10.8.8.8'), "a friend's server leaked into the list");
  assert.ok(!r.stdout.includes('10.9.9.9'), 'a player leaked into the list');
});

test('setup refuses a server without HTTPS unless --allow-http is given', async () => {
  const configFile = path.join(home, '.openclaw', 'shield', 'config.json');
  let r = await run(['setup', '--server', '1'], { env: { PLEX_TOKEN: SENTINEL } });
  assert.strictEqual(r.code, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /no HTTPS connection.*--allow-http/s);
  assert.ok(!fs.existsSync(configFile), 'nothing may be stored');

  r = await run(['setup', '--server', '1', '--allow-http'], { env: { PLEX_TOKEN: SENTINEL } });
  assert.strictEqual(r.code, 0, r.stdout + r.stderr);
  assert.strictEqual(JSON.parse(r.stdout).plex_url, 'http://192.168.1.20:32400');
  assert.match(r.stderr, /plain HTTP/);
  assertNoLeak(r);
});

test('setup sets an ADB target only when --shield-ip is given', async () => {
  let r = await run(['setup'], { env: { PLEX_TOKEN: SENTINEL } });
  assert.strictEqual(r.code, 0, r.stdout + r.stderr);
  assert.strictEqual(JSON.parse(r.stdout).shield_ip, null);
  assert.deepStrictEqual(r.spawned, [], 'setup must not run adb');
  r = await run(['setup', '--shield-ip', '192.168.1.50'], { env: { PLEX_TOKEN: SENTINEL } });
  assert.strictEqual(r.code, 0, r.stdout + r.stderr);
  assert.strictEqual(JSON.parse(r.stdout).shield_ip, '192.168.1.50');
});

test('configure warns when the Plex URL is plain HTTP', async () => {
  const r = await run(['configure', '--shield-ip', '127.0.0.1', '--plex-url', mock.base, '--token-stdin'],
    { stdin: `${SENTINEL}\n` });
  assert.strictEqual(r.code, 0, r.stdout + r.stderr);
  assert.match(r.stderr, /plain HTTP/);
});

test('format --lang accepts it/en only and does not repeat a bad value', async () => {
  let r = await run(['configure', '--shield-ip', '127.0.0.1', '--plex-url', mock.base, '--token-stdin'],
    { stdin: `${SENTINEL}\n` });
  assert.strictEqual(r.code, 0, r.stdout + r.stderr);
  r = await run(['format', '--lang', 'xx-bad-lang'], { stdin: '{"query":"q","results":[]}' });
  assert.strictEqual(r.code, 2);
  assert.match(r.stderr, /must be one of en, it|must be one of it, en/);
  assert.ok(!r.stderr.includes('xx-bad-lang'));
  r = await run(['format', '--lang', 'en'], { stdin: '{"query":"q","results":[]}' });
  assert.strictEqual(r.code, 0, r.stderr);
  assert.match(r.stdout, /no results found/);
  r = await run(['format'], { stdin: '{"query":"q","results":[]}', env: { PLEX_FORMAT_LANG: 'en' } });
  assert.match(r.stdout, /no results found/);
  r = await run(['format'], { stdin: '{"query":"q","results":[]}' });
  assert.match(r.stdout, /nessun risultato trovato/);
});

test('health without shield_ip is Plex-only: no adb process at all', async () => {
  const dir = path.join(home, '.openclaw', 'shield');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({
    plex_url: mock.base, plex_token: SENTINEL, shield_ip: null, adb_port: 5555
  }));
  const r = await run(['health']);
  assert.strictEqual(r.code, 0, r.stderr);
  assert.deepStrictEqual(r.spawned, [], 'health ran adb without a configured Shield');
  const out = JSON.parse(r.stdout);
  assert.strictEqual(out.adb_connected, false);
  assert.match(out.adb_message, /not configured/);
  assert.strictEqual(out.plex.friendlyName, 'Test Server');
  assertNoLeak(r);
});

test('re-running setup without --shield-ip clears an ADB target left by an older setup', async () => {
  const dir = path.join(home, '.openclaw', 'shield');
  fs.mkdirSync(dir, { recursive: true });
  // what 1.1.0's setup stored: the Plex server's address as the ADB target
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({
    plex_url: 'http://127.0.0.1:32400', plex_token: SENTINEL, shield_ip: '127.0.0.1', adb_port: 5555
  }));
  const r = await run(['setup'], { env: { PLEX_TOKEN: SENTINEL } });
  assert.strictEqual(r.code, 0, r.stdout + r.stderr);
  assert.strictEqual(JSON.parse(r.stdout).shield_ip, null);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')).shield_ip, null);
  assert.deepStrictEqual(r.spawned, []);
});

test('plex.tv is asked for HTTPS and relay connections', async () => {
  const r = await run(['discover'], { env: { PLEX_TOKEN: SENTINEL } });
  assert.strictEqual(r.code, 0, r.stderr);
  const q = new URL(mock.requests[0].url, 'http://mock').searchParams;
  assert.strictEqual(q.get('includeHttps'), '1');
  assert.strictEqual(q.get('includeRelay'), '1');
  assert.strictEqual(JSON.parse(r.stdout).servers[0].localUrl, 'https://127-0-0-1.abc123.plex.direct:32400');
});
