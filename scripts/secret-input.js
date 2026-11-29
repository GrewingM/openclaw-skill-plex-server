'use strict';
/**
 * Secret input without the command line.
 *
 * Resolution order for a secret:
 *   1. environment variable
 *   2. stdin, only when the caller passed an explicit --*-stdin flag
 *   3. no-echo prompt, only when stdin is an interactive terminal
 * Anything else fails fast with a SecretInputError, so a non-interactive caller (an agent)
 * never hangs waiting for input. Secrets are never read from argv, never echoed, never logged.
 */

class SecretInputError extends Error {}

/** Read all of stdin and return it split into lines (line endings removed, nothing else trimmed). */
function readStdinLines(input = process.stdin) {
  return new Promise((resolve, reject) => {
    let data = '';
    input.setEncoding('utf8');
    input.on('data', chunk => { data += chunk; });
    input.on('end', () => resolve(data.split(/\r?\n/)));
    input.on('error', reject);
  });
}

function readStdinFirstLine(input = process.stdin) {
  return readStdinLines(input).then(lines => lines[0] || '');
}

/** Prompt on stderr and read a line from the terminal without echoing it. */
function promptHidden(question, { input = process.stdin, output = process.stderr } = {}) {
  return new Promise((resolve, reject) => {
    if (!input.isTTY || typeof input.setRawMode !== 'function') {
      reject(new SecretInputError('No interactive terminal available for a hidden prompt.'));
      return;
    }
    let value = '';
    const finish = (err) => {
      input.removeListener('data', onData);
      input.setRawMode(false);
      input.pause();
      output.write('\n');
      if (err) reject(err); else resolve(value);
    };
    const onData = (chunk) => {
      if (chunk.startsWith('\u001b')) return; // arrow keys and other escape sequences
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') { finish(); return; }
        if (ch === '\u0003') { finish(new SecretInputError('Cancelled.')); return; } // Ctrl+C
        if (ch === '\u0004') { // Ctrl+D
          if (value === '') { finish(new SecretInputError('Cancelled.')); return; }
          finish(); return;
        }
        if (ch === '\u007f' || ch === '\b') { value = value.slice(0, -1); continue; }
        if (ch < ' ') continue; // other control characters
        value += ch;
      }
    };
    output.write(question);
    input.setEncoding('utf8');
    input.setRawMode(true);
    input.resume();
    input.on('data', onData);
  });
}

/**
 * Resolve one secret.
 * @param {object} o
 * @param {string} o.envName       environment variable checked first
 * @param {boolean} o.useStdin     the caller passed the explicit --*-stdin flag
 * @param {string} o.promptText    hidden prompt shown on a terminal
 * @param {string} o.missingHelp   message when no source is available (must not contain secrets)
 * @returns {Promise<{value: string, source: 'env'|'stdin'|'prompt'}>}
 */
async function resolveSecret({ envName, useStdin, promptText, missingHelp,
  env = process.env, input = process.stdin, output = process.stderr }) {
  const fromEnv = env[envName];
  if (fromEnv !== undefined && fromEnv !== '') return { value: fromEnv, source: 'env' };
  if (useStdin) {
    const value = await readStdinFirstLine(input);
    if (value === '') throw new SecretInputError('The stdin flag was given but stdin was empty.');
    return { value, source: 'stdin' };
  }
  if (input.isTTY) {
    const value = await promptHidden(promptText, { input, output });
    if (value === '') throw new SecretInputError('No value entered.');
    return { value, source: 'prompt' };
  }
  throw new SecretInputError(missingHelp);
}

/** A copy of process.env without the named variables, for child processes. */
function envWithout(names, env = process.env) {
  const copy = { ...env };
  for (const n of names) delete copy[n];
  return copy;
}

module.exports = { SecretInputError, resolveSecret, promptHidden, readStdinLines, readStdinFirstLine, envWithout };
