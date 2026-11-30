'use strict';
// Runs the CLI in-process with plex.tv discovery pointed at a local mock.
// Usage: node [--require spy-child.js] run-cli.js <resources-url> <command> [args...]
// The test hook lives in lib/plex-http.js (shared module instance); the entry point runs on load.
const { setPlexTvResourcesUrl } = require('../../scripts/lib/plex-http');

const [resourcesUrl, ...rest] = process.argv.slice(2);
setPlexTvResourcesUrl(resourcesUrl);
process.argv = [process.argv[0], 'shield-cli.js', ...rest];
require('../../scripts/shield-cli.js');
