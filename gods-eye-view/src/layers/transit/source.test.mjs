import assert from 'node:assert/strict';
import test from 'node:test';
import { createTransitSource } from './source.js';

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

test('the feed catalog is read from the public catalog route', async () => {
  const requested = [];
  const feeds = [
    {
      id: 'mbta',
      name: 'MBTA',
      center: { lat: 42.36, lon: -71.06 },
      loadRadiusKm: 60,
    },
  ];
  const source = createTransitSource({
    fetchImpl: async (url) => {
      requested.push(url);
      return json({ feeds });
    },
  });
  assert.deepEqual(await source.getFeeds(), feeds);
  assert.deepEqual(requested, ['/api/transit/feeds']);
});

test('feed catalog failures are reported', async () => {
  const failing = createTransitSource({ fetchImpl: async () => json({}, 503) });
  await assert.rejects(failing.getFeeds(), /Transit feeds HTTP 503/);
  const malformed = createTransitSource({
    fetchImpl: async () => json({ feeds: {} }),
  });
  await assert.rejects(malformed.getFeeds(), /Malformed transit feed catalog/);
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(
    createTransitSource({
      fetchImpl: async () => json({ feeds: [] }),
    }).getFeeds({ signal: aborted.signal }),
    (error) => error.name === 'AbortError',
  );
});

test('stops near a point come back as a plain list', async () => {
  const requested = [];
  const stops = [{ id: '490020287E', name: 'Addington Street', lat: 51.5, lon: -0.11, lines: ['341'] }];
  const source = createTransitSource({
    fetchImpl: async (url) => {
      requested.push(url);
      return json({ feedId: 'tfl-london', stops });
    },
  });
  assert.deepEqual(
    await source.getStops('tfl-london', { lat: 51.5074, lon: -0.1278, radiusKm: 1 }),
    stops,
  );
  assert.deepEqual(requested, [
    '/api/transit/stops?feed=tfl-london&lat=51.5074&lon=-0.1278&radiusKm=1',
  ]);
  const malformed = createTransitSource({
    fetchImpl: async () => json({ stops: {} }),
  });
  await assert.rejects(malformed.getStops('tfl-london', {}), /Malformed transit stops/);
  const failing = createTransitSource({ fetchImpl: async () => json({}, 503) });
  await assert.rejects(failing.getStops('tfl-london', {}), /Transit stops HTTP 503/);
});

test('departures at one stop come back with the board body', async () => {
  const requested = [];
  const body = {
    feedId: 'tfl-london',
    stop: '490020287E',
    fetchedAt: 1796676000,
    departures: [
      { lineId: '341', lineName: '341', destination: 'Meridian Water', timeToStation: 329 },
    ],
  };
  const source = createTransitSource({
    fetchImpl: async (url) => {
      requested.push(url);
      return json(body);
    },
  });
  assert.deepEqual(await source.getDepartures('tfl-london', '490020287E'), body);
  assert.deepEqual(requested, ['/api/transit/departures?feed=tfl-london&stop=490020287E']);
  const malformed = createTransitSource({
    fetchImpl: async () => json({ departures: {} }),
  });
  await assert.rejects(
    malformed.getDepartures('tfl-london', '490020287E'),
    /Malformed transit departures/,
  );
  const failing = createTransitSource({ fetchImpl: async () => json({}, 503) });
  await assert.rejects(
    failing.getDepartures('tfl-london', '490020287E'),
    /Transit departures HTTP 503/,
  );
});

test('Tube line statuses come back as a plain list', async () => {
  const lines = [{ id: 'central', name: 'Central', mode: 'tube', status: 'Good Service', severity: 10 }];
  const source = createTransitSource({
    fetchImpl: async (url) => {
      assert.equal(url, '/api/transit/tfl/status');
      return json({ fetchedAt: 1796676000, lines });
    },
  });
  assert.deepEqual(await source.getTubeStatus(), { fetchedAt: 1796676000, lines });
  const malformed = createTransitSource({
    fetchImpl: async () => json({ lines: {} }),
  });
  await assert.rejects(malformed.getTubeStatus(), /Malformed Tube status/);
});
