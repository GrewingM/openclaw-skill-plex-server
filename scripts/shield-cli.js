#!/usr/bin/env node
/**
 * Nvidia Shield & Plex Media Server CLI
 * Usage: node shield-cli.js <command> [args]
 *
 * The Plex token never goes on the command line or into a URL. It comes from the PLEX_TOKEN
 * environment variable, a hidden prompt, or stdin (--token-stdin), and is sent to Plex only in
 * the X-Plex-Token request header. Requires Node.js 18+ (built-in fetch).
 *
 * This file is the entry point: it checks the stored config and the token, then hands each
 * command to its handler. The code lives in small modules under lib/:
 *   lib/output.js      redaction of everything printed
 *   lib/config.js      config.json storage and the runtime token
 *   lib/validate.js    shape checks for hosts, ports, URLs and tokens
 *   lib/args.js        flag parsing and token input for discover/setup/configure
 *   lib/plex-http.js   requests to plex.tv and the Plex server (token in a header only)
 *   lib/adb.js         adb helpers (Shield only, without the token in the environment)
 *   lib/usage.js       usage text
 *   lib/cmd-*.js       one handler per command
 */

const { guardOutput, outputSecrets, redactSecrets } = require('./lib/output');
const { loadConfig, runtimeToken, TOKEN_ENV, TOKEN_HELP, ARG_HAS_TOKEN } = require('./lib/config');
const { isHost, isPort, isPlexUrl, isTokenShape } = require('./lib/validate');
const { parseSetupArgs } = require('./lib/args');
const { fetchResources, plexApi, buildPlexUrl, setPlexTvResourcesUrl } = require('./lib/plex-http');
const { printUsage } = require('./lib/usage');
const { discover, setupOrConfigure } = require('./lib/cmd-setup');
const plexCommands = require('./lib/cmd-plex');
const adbCommands = require('./lib/cmd-adb');
const { search, format } = require('./lib/cmd-search');

// Commands that run after the token and config checks below: name -> handler(args, config).
const COMMANDS = { ...plexCommands, ...adbCommands, search, format };

// Checks for every command except discover/setup/configure. Exits on the first failure.
function checkRuntime(command, args, config) {
  if (!runtimeToken(config)) {
    console.error(`Error: ${TOKEN_HELP} Then run: node shield-cli.js setup`);
    process.exit(1);
  }
  if (!isTokenShape(runtimeToken(config))) {
    console.error(`Error: the Plex token (${TOKEN_ENV} or config.json) does not look like a Plex token `
      + '(8-512 letters, digits, ".", "_", "~" or "-"). Nothing was sent.');
    process.exit(1);
  }
  outputSecrets.add(runtimeToken(config));
  // e.g. a search query that contains the token would put it into a request URL and the output
  if (args.some(a => a.includes(runtimeToken(config)))) {
    console.error(`Error: ${ARG_HAS_TOKEN}`);
    process.exit(2);
  }
  if (!config.plex_url) {
    console.error('Error: Not configured. Run: node shield-cli.js setup');
    process.exit(1);
  }
  // Values loaded from config.json get the same shape checks as on the command line.
  if (!isPlexUrl(config.plex_url)) {
    console.error('Error: plex_url in config.json must be http(s)://host[:port] with no path, query, '
      + 'user info or fragment. Run configure again.');
    process.exit(1);
  }
  if ((config.shield_ip != null && !isHost(config.shield_ip)) || !isPort(config.adb_port ?? 5555)) {
    console.error('Error: shield_ip or adb_port in config.json is not valid. Run configure again.');
    process.exit(1);
  }

  // Commands that need ADB
  if (Object.hasOwn(adbCommands, command) && !config.shield_ip) {
    console.error('Error: Shield IP not configured. Run: node shield-cli.js setup --shield-ip IP');
    process.exit(1);
  }
}

async function main() {
  guardOutput();
  const command = process.argv[2];
  const args = process.argv.slice(3);

  if (!command) {
    printUsage();
    process.exit(1);
  }

  if (command === 'discover') {
    await discover(args);
    return;
  }

  if (command === 'configure' || command === 'setup') {
    await setupOrConfigure(command, args);
    return;
  }

  const config = loadConfig();
  checkRuntime(command, args, config);

  try {
    if (!Object.hasOwn(COMMANDS, command)) {
      console.error('Unknown command. Run without arguments for usage.');
      process.exit(1);
    }
    await COMMANDS[command](args, config);
  } catch (e) {
    console.error(`Error: ${e.message}`);
    process.exit(1);
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error(err);
    process.exit(1);
  });
}

module.exports = {
  main,
  parseSetupArgs,
  fetchResources,
  plexApi,
  buildPlexUrl,
  runtimeToken,
  redactSecrets,
  // Tests point discovery at a local mock server. Deliberately not configurable through the
  // environment or argv, so nothing outside this process can redirect the token elsewhere.
  _test: { setPlexTvResourcesUrl }
};
