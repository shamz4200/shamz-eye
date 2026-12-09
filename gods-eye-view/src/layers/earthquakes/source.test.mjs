import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EARTHQUAKE_EMSC_LIMIT,
  EARTHQUAKE_USGS_URLS,
  EMSC_FDSN_URL,
  createEarthquakeSource,
  createEmscEarthquakeSource,
  createUsgsEarthquakeSource,
  earthquakeWindowMs,
} from './source.js';

const usgsFixture = {
  features: [
    {
      id: 'us-small',
      geometry: { type: 'Point', coordinates: [10, 20, 5] },
      properties: { mag: 1.5, place: 'Small', time: 1000 },
    },
    {
      id: 'us-big',
      geometry: { type: 'Point', coordinates: [11, 21, 6] },
      properties: { mag: 4.0, place: 'Big', time: 2000, tsunami: 1 },
    },
  ],
};

const emscFixture = {
  features: [
    {
      id: '20261209_0000001',
      geometry: { type: 'Point', coordinates: [10, 20, -5] },
      properties: {
        mag: 3.1,
        time: '2026-12-09T10:00:00.0Z',
        flynn_region: 'TEST REGION',
        depth: 5,
      },
    },
  ],
};

function stubFetch(calls, payload, { ok = true, status = 200 } = {}) {
  return async (url, options) => {
    calls.push({ url, options });
    return { ok, status, json: async () => payload };
  };
}

test('USGS source defaults to the 24h feed at M2.5+', async () => {
  const calls = [];
  const source = createUsgsEarthquakeSource({
    fetchImpl: stubFetch(calls, usgsFixture),
  });
  const rows = await source.getSnapshot({});
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, EARTHQUAKE_USGS_URLS['24h']);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].stableId, 'us-big');
  assert.equal(rows[0].tsunami, true);
});

test('USGS source switches to the 30-day feed and honors M1+', async () => {
  const calls = [];
  const source = createUsgsEarthquakeSource({
    fetchImpl: stubFetch(calls, usgsFixture),
  });
  const rows = await source.getSnapshot({ window: '30d', minMag: 1.0 });
  assert.equal(calls[0].url, EARTHQUAKE_USGS_URLS['30d']);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].stableId, 'us-small');
});

test('USGS source reports HTTP and malformed-feed failures', async () => {
  const httpFail = createUsgsEarthquakeSource({
    fetchImpl: stubFetch([], null, { ok: false, status: 503 }),
  });
  await assert.rejects(httpFail.getSnapshot({}), /USGS HTTP 503/);
  const malformed = createUsgsEarthquakeSource({
    fetchImpl: stubFetch([], { features: 'nope' }),
  });
  await assert.rejects(malformed.getSnapshot({}), /Malformed USGS response/);
});

test('EMSC source queries FDSN with the window, floor and newest-first order', async () => {
  const calls = [];
  const source = createEmscEarthquakeSource({
    fetchImpl: stubFetch(calls, emscFixture),
  });
  const before = Date.now();
  const rows = await source.getSnapshot({ window: '30d', minMag: 1.0 });
  const after = Date.now();
  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url);
  assert.equal(`${url.origin}${url.pathname}`, EMSC_FDSN_URL);
  assert.equal(url.searchParams.get('format'), 'json');
  assert.equal(url.searchParams.get('minmag'), '1');
  assert.equal(url.searchParams.get('limit'), String(EARTHQUAKE_EMSC_LIMIT));
  assert.equal(url.searchParams.get('orderby'), 'time-desc');
  const start = Date.parse(url.searchParams.get('starttime'));
  const end = Date.parse(url.searchParams.get('endtime'));
  assert.ok(end >= before && end <= after + 1000, 'endtime is now');
  assert.ok(
    Math.abs(end - start - earthquakeWindowMs('30d')) < 5000,
    'starttime is one window before endtime',
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].source, 'emsc');
  assert.equal(rows[0].place, 'TEST REGION');
});

test('EMSC source reports HTTP and malformed-feed failures', async () => {
  const httpFail = createEmscEarthquakeSource({
    fetchImpl: stubFetch([], null, { ok: false, status: 500 }),
  });
  await assert.rejects(httpFail.getSnapshot({}), /EMSC HTTP 500/);
  const malformed = createEmscEarthquakeSource({
    fetchImpl: stubFetch([], { features: null }),
  });
  await assert.rejects(malformed.getSnapshot({}), /Malformed EMSC response/);
});

test('composite source dispatches USGS by default and EMSC on request', async () => {
  const calls = [];
  const source = createEarthquakeSource({
    fetchImpl: async (url, options) => {
      calls.push(url);
      const payload = url.startsWith(EMSC_FDSN_URL)
        ? emscFixture
        : usgsFixture;
      return { ok: true, status: 200, json: async () => payload };
    },
  });
  const usgsRows = await source.getSnapshot({ signal: undefined });
  assert.ok(calls[0].includes('earthquake.usgs.gov'));
  assert.equal(usgsRows[0].source, 'usgs');
  const emscRows = await source.getSnapshot({ source: 'emsc' });
  assert.ok(calls[1].startsWith(EMSC_FDSN_URL));
  assert.equal(emscRows[0].source, 'emsc');
});

test('earthquakeWindowMs covers 24h and 30d and falls back to 24h', () => {
  assert.equal(earthquakeWindowMs('24h'), 24 * 60 * 60 * 1000);
  assert.equal(earthquakeWindowMs('30d'), 30 * 24 * 60 * 60 * 1000);
  assert.equal(earthquakeWindowMs('bogus'), earthquakeWindowMs('24h'));
});
