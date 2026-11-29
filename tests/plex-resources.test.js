'use strict';
// Unit tests for the plex.tv resources parser and the connection choice used by setup.
const test = require('node:test');
const assert = require('node:assert');
const { parseResources, chooseConnection } = require('../scripts/plex-resources');

const conn = (attrs) => `<Connection ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`;

test('attributes are read in any order, entities decoded, non-servers and shared servers skipped', () => {
  const xml = `<MediaContainer>
    <Device owned="1" provides="player" name="TV"/>
    <Device provides="server" owned="0" name="Shared">${conn({ protocol: 'https', address: '1.1.1.1', uri: 'https://a.plex.direct:32400', local: '1' })}</Device>
    <Device platform="Linux" owned="1" name="Tom &amp; Jerry" provides="server,provider">
      ${conn({ uri: 'https://b.plex.direct:32400', local: '1', address: '10.0.0.2', protocol: 'https', port: '32400' })}
    </Device>
    <Device provides="server" owned="1" name="Bare"/>
  </MediaContainer>`;
  const servers = parseResources(xml);
  assert.deepStrictEqual(servers.map(s => s.name), ['Tom & Jerry', 'Bare']);
  assert.strictEqual(servers[0].connections[0].address, '10.0.0.2');
  assert.deepStrictEqual(servers[1].connections, []);
  assert.deepStrictEqual(servers.map(s => s.index), [0, 1]);
});

test('connections never come from another device', () => {
  const xml = `<Device name="A" provides="server" owned="1">${conn({ protocol: 'http', address: '10.0.0.1', uri: 'http://10.0.0.1:32400', local: '1' })}</Device>
    <Device name="B" provides="server" owned="1">${conn({ protocol: 'https', address: '10.0.0.2', uri: 'https://x.plex.direct:32400', local: '1' })}</Device>`;
  const [a, b] = parseResources(xml);
  assert.strictEqual(chooseConnection(a), null, 'A has no HTTPS, and B\'s must not be borrowed');
  assert.strictEqual(chooseConnection(b).address, '10.0.0.2');
});

test('HTTPS first (local, remote, relay); HTTP only with allowHttp, never via relay', () => {
  const server = { connections: [
    { protocol: 'http', address: 'h', uri: 'http://h:32400', local: true, relay: false },
    { protocol: 'https', address: 'r', uri: 'https://r.plex.direct:443', local: false, relay: true },
    { protocol: 'https', address: 'w', uri: 'https://w.plex.direct:32400', local: false, relay: false }
  ] };
  assert.strictEqual(chooseConnection(server).address, 'w');
  server.connections.push({ protocol: 'https', address: 'l', uri: 'https://l.plex.direct:32400', local: true, relay: false });
  assert.strictEqual(chooseConnection(server).address, 'l');
  const httpOnly = { connections: [
    { protocol: 'http', address: 'relay', uri: 'http://relay:80', local: false, relay: true },
    { protocol: 'http', address: 'remote', uri: 'http://remote:32400', local: false, relay: false },
    { protocol: 'http', address: 'lan', uri: 'http://lan:32400', local: true, relay: false }
  ] };
  assert.strictEqual(chooseConnection(httpOnly), null);
  assert.strictEqual(chooseConnection(httpOnly, { allowHttp: true }).address, 'lan');
});

test('a connection whose uri does not match its protocol is ignored', () => {
  const server = { connections: [{ protocol: 'https', address: 'x', uri: 'http://x:32400', local: true, relay: false }] };
  assert.strictEqual(chooseConnection(server), null);
  assert.strictEqual(chooseConnection(server, { allowHttp: true }), null);
});

test('numeric character references are decoded, in one pass with named entities', () => {
  const xml = `<Device name="Espa&#241;ol &#x26; Co &amp;#45;" provides="server" owned="1">
    <Connection protocol="https" address="10.0.0.2" uri="https://10&#45;0&#x2D;0-2.abc.plex.direct:32400" local="1"/>
  </Device>`;
  const [s] = parseResources(xml);
  assert.strictEqual(s.name, 'Español & Co &#45;');
  assert.strictEqual(s.connections[0].uri, 'https://10-0-0-2.abc.plex.direct:32400');
});
