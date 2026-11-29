'use strict';
// Local stand-in for plex.tv/api/resources and a Plex Media Server. Records every request.
const http = require('http');

const RESOURCES_XML = `<?xml version="1.0" encoding="UTF-8"?>
<MediaContainer size="1">
<Device name="Test Server" product="Plex Media Server" productVersion="1.40.0" platform="Linux" provides="server" owned="1" accessToken="SERVERaccessTOKEN99">
<Connection protocol="http" address="127.0.0.1" port="32400" uri="http://127.0.0.1:32400" local="1"/>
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
      res.setHeader('Content-Type', 'application/xml');
      res.end(RESOURCES_XML);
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
