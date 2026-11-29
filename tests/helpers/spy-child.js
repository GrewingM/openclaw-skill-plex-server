'use strict';
// Preloaded with `node --require` in tests. Replaces child_process launchers with a recorder,
// so tests can assert which programs would run, with which argv and environment, without
// running adb or curl. Each call is appended as one JSON line to $SPY_FILE.
//
// The child environment is the developer's real environment, which may hold unrelated secrets,
// so it is never written out: only whether PLEX_TOKEN (any case) is present and which of the
// test sentinels in $SPY_FORBIDDEN (a JSON array) appear in its values.
const cp = require('child_process');
const fs = require('fs');

const forbidden = JSON.parse(process.env.SPY_FORBIDDEN || '[]');

function record(cmd, args, opts) {
  const env = (opts && opts.env) || process.env;
  const values = Object.entries(env).filter(([k]) => !k.startsWith('SPY_')).map(([, v]) => String(v));
  fs.appendFileSync(process.env.SPY_FILE, JSON.stringify({
    cmd,
    args: Array.isArray(args) ? args : [],
    hasTokenVar: Object.keys(env).some(k => k.toUpperCase() === 'PLEX_TOKEN'),
    sentinelsInEnv: forbidden.filter(s => values.some(v => v.includes(s)))
  }) + '\n');
}

cp.spawnSync = (cmd, args, opts) => {
  record(cmd, args, opts);
  const out = cmd === 'adb' && args[0] === 'connect' ? 'connected to fake' : 'fake output';
  return { stdout: out, stderr: '', status: 0 };
};
for (const name of ['spawn', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) {
  cp[name] = (cmd, args, opts) => {
    record(cmd, args, opts);
    throw new Error(`unexpected child_process.${name}`);
  };
}
