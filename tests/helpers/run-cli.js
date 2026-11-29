'use strict';
// Runs the CLI in-process with plex.tv discovery pointed at a local mock.
// Usage: node [--require spy-child.js] run-cli.js <resources-url> <command> [args...]
const cli = require('../../scripts/shield-cli.js');

const [resourcesUrl, ...rest] = process.argv.slice(2);
cli._test.setPlexTvResourcesUrl(resourcesUrl);
process.argv = [process.argv[0], 'shield-cli.js', ...rest];
cli.main().catch(err => {
  console.error(err);
  process.exit(1);
});
