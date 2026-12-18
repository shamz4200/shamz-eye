import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { createRadioProxyMiddleware } from '../../server/providers/radio/catalog.js';
import {
  createIcecastNowPlaying,
  matchIcecastSongs,
  normalizeIcecastStationName,
  normalizeIcecastStreamUrl,
  parseIcecastDirectoryXml,
} from '../../server/providers/radio/icecast.js';

const DIRECTORY_XML = `<directory>
<entry><server_name>Test FM</server_name><server_type>audio/mpeg</server_type><bitrate>128</bitrate><listen_url>http://ice.example.org:8000/test.mp3</listen_url><current_song>Artist - Track One</current_song><genre>Test</genre></entry>
<entry><server_name>Echo Station</server_name><server_type>audio/mpeg</server_type><bitrate>96</bitrate><listen_url>http://ice.example.org:8000/echo</listen_url><current_song>Echo Station</current_song><genre>Test</genre></entry>
<entry><server_name>Nameless Stream</server_name><server_type>audio/mpeg</server_type><bitrate>192</bitrate><listen_url></listen_url><current_song>Singer - Name Only Song</current_song><genre>Test</genre></entry>
<entry><server_name>Silent FM</server_name><server_type>audio/mpeg</server_type><bitrate>128</bitrate><listen_url>http://ice.example.org:8000/silent</listen_url><current_song></current_song><genre>Test</genre></entry>
</directory>`;

function directoryResponse(xml = DIRECTORY_XML, status = 200) {
  return new Response(xml, {
    status,
    headers: { 'Content-Type': 'application/xml' },
  });
}

function invoke(middleware, { url, method = 'GET', body = null } = {}) {
  return new Promise((resolve, reject) => {
    const result = { status: 0, headers: {}, body: '' };
    const req = new EventEmitter();
    req.url = url;
    req.method = method;
    const res = {
      writeHead(status, headers = {}) {
        result.status = status;
        result.headers = headers;
      },
      end(data = '') {
        result.body = String(data);
        resolve(result);
      },
    };
    Promise.resolve(middleware(req, res)).catch(reject);
    if (body !== null) {
      req.emit('data', Buffer.from(body));
      req.emit('end');
    } else {
      req.emit('end');
    }
  });
}

test('icecast stream URLs match on host and path, ignoring scheme, port and query', () => {
  assert.equal(
    normalizeIcecastStreamUrl('https://ice.example.org:8443/test.mp3?x=1'),
    normalizeIcecastStreamUrl('http://ice.example.org:8000/test.mp3'),
  );
  assert.equal(
    normalizeIcecastStreamUrl('https://ice.example.org/test.mp3/'),
    'ice.example.org/test.mp3',
  );
  assert.equal(normalizeIcecastStreamUrl('not a url'), null);
  assert.equal(normalizeIcecastStreamUrl(''), null);
  assert.equal(normalizeIcecastStationName('Test FM!'), 'testfm');
});

test('icecast directory parsing decodes XML entities in songs and names', () => {
  const directory = parseIcecastDirectoryXml(`<directory>
<entry><server_name>Rock &amp; Roll FM</server_name><server_type>audio/mpeg</server_type><bitrate>128</bitrate><listen_url>http://ice.example.org:8000/rock</listen_url><current_song>Tom &amp; Jerry &#8212; Chase</current_song><genre>Test</genre></entry>
</directory>`);
  assert.equal(
    directory.byUrl.get('ice.example.org/rock'),
    'Tom & Jerry — Chase',
  );
  assert.equal(directory.byName.get('rockrollfm'), 'Tom & Jerry — Chase');
});

test('icecast directory parsing keeps songs and drops name echoes and empty songs', () => {
  const directory = parseIcecastDirectoryXml(DIRECTORY_XML);
  assert.equal(
    directory.byUrl.get('ice.example.org/test.mp3'),
    'Artist - Track One',
  );
  // The song that just echoes the station name is directory junk.
  assert.equal(directory.byUrl.has('ice.example.org/echo'), false);
  assert.equal(directory.byName.has('echostation'), false);
  // No listen URL: name-only match still works.
  assert.equal(
    directory.byName.get('namelessstream'),
    'Singer - Name Only Song',
  );
  // Empty song: no entry at all.
  assert.equal(directory.byUrl.has('ice.example.org/silent'), false);
  assert.equal(directory.byName.has('silentfm'), false);
});

test('icecast matching prefers the stream URL over the station name', () => {
  const directory = parseIcecastDirectoryXml(DIRECTORY_XML);
  const songs = matchIcecastSongs(directory, [
    {
      url: 'https://ice.example.org:8443/test.mp3',
      name: 'Test FM',
    },
    { url: 'https://other.example.org/live', name: 'Nameless Stream' },
    { url: 'https://nowhere.example.org/x', name: 'No Such Station' },
  ]);
  assert.deepEqual(songs, {
    'https://ice.example.org:8443/test.mp3': 'Artist - Track One',
    'https://other.example.org/live': 'Singer - Name Only Song',
  });
});

test('icecast now-playing caches the directory within its 60 s window', async () => {
  let fetches = 0;
  const nowPlaying = createIcecastNowPlaying({
    fetchImpl: async () => {
      fetches += 1;
      return directoryResponse();
    },
    now: () => 1_000_000,
  });
  const first = await nowPlaying.getNowPlaying([
    { url: 'http://ice.example.org:8000/test.mp3', name: 'Test FM' },
  ]);
  assert.equal(first.stale, false);
  assert.deepEqual(first.songs, {
    'http://ice.example.org:8000/test.mp3': 'Artist - Track One',
  });
  const second = await nowPlaying.getNowPlaying([
    { url: 'http://ice.example.org:8000/test.mp3', name: 'Test FM' },
  ]);
  assert.equal(second.stale, false);
  assert.equal(fetches, 1);
});

test('icecast now-playing serves the stale copy once the cache expires', async () => {
  let clock = 1_000_000;
  let fail = false;
  const nowPlaying = createIcecastNowPlaying({
    fetchImpl: async () => {
      if (fail) throw new Error('directory down');
      return directoryResponse();
    },
    now: () => clock,
  });
  await nowPlaying.getNowPlaying([
    { url: 'http://ice.example.org:8000/test.mp3', name: 'Test FM' },
  ]);
  clock += 61_000;
  fail = true;
  const stale = await nowPlaying.getNowPlaying([
    { url: 'http://ice.example.org:8000/test.mp3', name: 'Test FM' },
  ]);
  assert.equal(stale.stale, true);
  assert.deepEqual(stale.songs, {
    'http://ice.example.org:8000/test.mp3': 'Artist - Track One',
  });
});

test('icecast now-playing throws with no warm cache when the directory is down', async () => {
  const nowPlaying = createIcecastNowPlaying({
    fetchImpl: async () => {
      throw new Error('directory down');
    },
  });
  await assert.rejects(
    nowPlaying.getNowPlaying([
      { url: 'http://ice.example.org:8000/test.mp3', name: 'Test FM' },
    ]),
    /directory down/,
  );
  await assert.rejects(nowPlaying.getNowPlaying([]), /No stations requested/);
});

test('now-playing route answers matched songs and rejects bad requests', async () => {
  const middleware = createRadioProxyMiddleware({
    icecastFetchImpl: async () => directoryResponse(),
  });
  const ok = await invoke(middleware, {
    url: '/now-playing',
    method: 'POST',
    body: JSON.stringify({
      stations: [
        {
          url: 'https://ice.example.org:8443/test.mp3',
          name: 'Test FM',
        },
        { url: 'https://nowhere.example.org/x', name: 'No Such Station' },
      ],
    }),
  });
  assert.equal(ok.status, 200);
  const payload = JSON.parse(ok.body);
  assert.equal(payload.stale, false);
  assert.deepEqual(payload.songs, {
    'https://ice.example.org:8443/test.mp3': 'Artist - Track One',
  });

  const get = await invoke(middleware, { url: '/now-playing' });
  assert.equal(get.status, 405);

  const empty = await invoke(middleware, {
    url: '/now-playing',
    method: 'POST',
    body: JSON.stringify({ stations: [] }),
  });
  assert.equal(empty.status, 400);

  const tooMany = await invoke(middleware, {
    url: '/now-playing',
    method: 'POST',
    body: JSON.stringify({
      stations: Array.from({ length: 201 }, (_, i) => ({
        url: `https://example.org/${i}`,
      })),
    }),
  });
  assert.equal(tooMany.status, 400);

  const garbage = await invoke(middleware, {
    url: '/now-playing',
    method: 'POST',
    body: '{not json',
  });
  assert.equal(garbage.status, 400);

  // An oversized body still gets its 400 on the same connection.
  const oversized = await invoke(middleware, {
    url: '/now-playing',
    method: 'POST',
    body: JSON.stringify({
      stations: Array.from({ length: 40 }, (_, i) => ({
        url: `https://example.org/${'x'.repeat(2000)}${i}`,
      })),
    }),
  });
  assert.equal(oversized.status, 400);
});

test('now-playing route answers 503 when the directory is unreachable', async () => {
  const middleware = createRadioProxyMiddleware({
    icecastFetchImpl: async () => {
      throw new Error('directory down');
    },
  });
  const result = await invoke(middleware, {
    url: '/now-playing',
    method: 'POST',
    body: JSON.stringify({
      stations: [{ url: 'https://ice.example.org:8443/test.mp3' }],
    }),
  });
  assert.equal(result.status, 503);
  assert.match(result.body, /temporarily unavailable/);
});

test('now-playing route shares the radio proxy fetch injection in tests', async () => {
  // A test that only injects the Radio Browser fetch must not break the
  // now-playing route: it falls back to the global fetch, which is stubbed
  // here through the same injection point.
  const middleware = createRadioProxyMiddleware({
    fetchImpl: async () => directoryResponse(),
  });
  const result = await invoke(middleware, {
    url: '/now-playing',
    method: 'POST',
    body: JSON.stringify({
      stations: [{ url: 'http://ice.example.org:8000/test.mp3' }],
    }),
  });
  assert.equal(result.status, 200);
  assert.deepEqual(JSON.parse(result.body).songs, {
    'http://ice.example.org:8000/test.mp3': 'Artist - Track One',
  });
});
