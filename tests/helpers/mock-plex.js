'use strict';
// Local stand-in for plex.tv/api/resources and a Plex Media Server. Records every request.
const http = require('http');

// Like a real account: a player and a friend's server (not owned) come before ours, and each
// device lists its own connections. Ours offers local HTTP, local HTTPS (plex.direct) and remote
// HTTPS; the second owned server offers plain HTTP only.
const RESOURCES_XML = `<?xml version="1.0" encoding="UTF-8"?>
<MediaContainer size="4">
<Device name="Living Room TV" product="Plex for Android (TV)" provides="client,player" owned="1">
<Connection protocol="http" address="10.9.9.9" port="32500" uri="http://10.9.9.9:32500" local="1"/>
</Device>
<Device name="Friend Server" product="Plex Media Server" provides="server" owned="0" accessToken="FRIENDaccessTOKEN77">
<Connection protocol="https" address="10.8.8.8" port="32400" uri="https://10-8-8-8.friend0000.plex.direct:32400" local="1"/>
<Connection protocol="http" address="10.8.8.8" port="32400" uri="http://10.8.8.8:32400" local="1"/>
</Device>
<Device name="Test Server" product="Plex Media Server" productVersion="1.40.0" platform="Linux" provides="server" owned="1" accessToken="SERVERaccessTOKEN99">
<Connection protocol="http" address="127.0.0.1" port="32400" uri="http://127.0.0.1:32400" local="1"/>
<Connection protocol="https" address="203.0.113.5" port="32400" uri="https://203-0-113-5.abc123.plex.direct:32400" local="0" relay="0"/>
<Connection protocol="https" address="127.0.0.1" port="32400" uri="https://127-0-0-1.abc123.plex.direct:32400" local="1" relay="0"/>
</Device>
<Device name="Second Server" product="Plex Media Server" productVersion="1.40.0" platform="Windows" provides="server" owned="1">
<Connection protocol="http" address="192.168.1.20" port="32400" uri="http://192.168.1.20:32400" local="1"/>
</Device>
</MediaContainer>`;

function startMock() {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push({ method: req.method, url: req.url, token: req.headers['x-plex-token'] || null });
    const json = (obj) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); };
    const path = req.url.split('?')[0];
    if (path === '/api/resources') {
      if (!req.headers['x-plex-token']) { res.statusCode = 401; res.end('unauthorized'); return; }
      // Like plex.tv: HTTPS and relay connections are listed only when the request asks for them.
      const q = new URL(req.url, 'http://mock').searchParams;
      let xml = RESOURCES_XML;
      if (q.get('includeHttps') !== '1') xml = xml.replace(/<Connection protocol="https"[^>]*\/>\n/g, '');
      if (q.get('includeRelay') !== '1') xml = xml.replace(/<Connection [^>]*relay="1"[^>]*\/>\n/g, '');
      res.setHeader('Content-Type', 'application/xml');
      res.end(xml);
    } else if (path === '/') {
      json({ MediaContainer: { friendlyName: 'Test Server', version: '1.40.0', platform: 'Linux', size: 0 } });
    } else if (path === '/status/sessions') {
      json({ MediaContainer: { Metadata: [] } });
    } else if (path === '/search' && req.url.includes('query=crafted')) {
      // A response whose ratingKey values try to steer the follow-up metadata requests.
      json({ MediaContainer: { Metadata: [
        { title: 'A', librarySectionTitle: 'Movies', ratingKey: '1?X-Plex-Token=x&' },
        { title: 'B', librarySectionTitle: 'Movies', ratingKey: '../../:/prefs' },
        { title: 'C', librarySectionTitle: 'Movies', ratingKey: '42' }
      ] } });
    } else if (path === '/library/metadata/42') {
      json({ MediaContainer: { Metadata: [{ duration: 60000 }] } });
    } else if (path === '/search') {
      json({ MediaContainer: { Metadata: [] } });
    } else if (path === '/updater/status') {
      // Like a real server: the download link carries the caller's token.
      const tok = req.headers['x-plex-token'];
      json({ MediaContainer: { Release: [{ version: '1.41.0',
        downloadURL: `https://plex.tv/downloads/latest/5?channel=8&X-Plex-Token=${tok}`, accessToken: tok }] } });
    } else {
      res.statusCode = 404;
      res.end('not found');
    }
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ base: `http://127.0.0.1:${port}`, requests, close: () => new Promise(r => server.close(r)) });
    });
  });
}

module.exports = { startMock };
