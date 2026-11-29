'use strict';
// Preloaded with `node --require` in tests. Replaces child_process launchers with a recorder,
// so tests can assert which programs would run, with which argv and environment, without
// running adb or curl. Each call is appended as one JSON line to $SPY_FILE.
const cp = require('child_process');
const fs = require('fs');

function record(cmd, args, opts) {
  const env = (opts && opts.env) || process.env;
  fs.appendFileSync(process.env.SPY_FILE, JSON.stringify({
    cmd,
    args: Array.isArray(args) ? args : [],
    envKeys: Object.keys(env),
    envValues: Object.values(env)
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
