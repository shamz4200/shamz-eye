import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import {
  cycloneProxy,
  parseCycloneStatus,
  parseJtwcListing,
  parseJtwcWarning,
  attachCycloneGeometry,
} from '../../server/providers/cyclones.js';

const BERTRAND = readFileSync(
  new URL('../data/fixtures/jtwc-bertrand-05s.txt', import.meta.url),
  'utf8',
);
const XAVIER_FINAL = readFileSync(
  new URL('../data/fixtures/jtwc-xavier-06p-final.txt', import.meta.url),
  'utf8',
);
// JTWC_NOW is 2026-12-07 11:35 UTC, when BERTRAND (issued 07 09:00Z) was live
// and XAVIER's final warning (issued 05 03:00Z) was already 2 days old.
const JTWC_NOW = Date.UTC(2026, 11, 7, 11, 35);

const NOW = Date.UTC(2026, 8, 16, 3, 35);
const TIME = '2026-09-16T03:00:00.000Z';
function status(overrides = {}) {
  return {
    activeStorms: [
      {
        id: 'ep152026',
        name: 'Fifteen-E',
        classification: 'PTC',
        intensity: '25',
        pressure: '1006',
        longitudeNumeric: -125.8,
        latitudeNumeric: 15.5,
        movementDir: 255,
        movementSpeed: 12,
        lastUpdate: TIME,
        forecastAdvisory: {
          advNum: '010',
          issuance: TIME,
          url: 'https://www.nhc.noaa.gov/text/MIATCMEP5.shtml',
        },
        ...overrides,
      },
    ],
  };
}
function collections(adv = '10') {
  const geometry = [
    { type: 'Point', coordinates: [-125.8, 15.5] },
    {
      type: 'LineString',
      coordinates: [
        [-125.8, 15.5],
        [-128, 15],
      ],
    },
    {
      type: 'Polygon',
      coordinates: [
        [
          [-126, 15],
          [-128, 15],
          [-127, 17],
          [-126, 15],
        ],
      ],
    },
  ];
  return geometry.map((shape, index) => ({
    type: 'FeatureCollection',
    features: [
      {
        type: 'Feature',
        properties: {
          idp_source: `ep152026-${adv.padStart(3, '0')}_5day_${['pts', 'lin', 'pgn'][index]}`,
          advisnum: adv,
          tau: 0,
          maxwind: 25,
          gust: 9999,
        },
        geometry: shape,
      },
    ],
  }));
}
function install(options = {}, preview = false) {
  let handler;
  const plugin = cycloneProxy({ now: () => NOW, ...options });
  plugin[preview ? 'configurePreviewServer' : 'configureServer']({
    middlewares: {
      use(path, callback) {
        assert.equal(path, '/api/cyclones');
        handler = callback;
      },
    },
  });
  const begin = (url = '/', method = 'GET') => {
    const res = new EventEmitter();
    res.writeHead = (code, headers) => {
      res.statusCode = code;
      res.headers = headers;
    };
    res.end = (body) => {
      res.body = body;
    };
    return { res, done: handler({ url, method }, res).then(() => res) };
  };
  return { begin, request: (url, method) => begin(url, method).done };
}
const body = (res) => JSON.parse(res.body);
const nextTurn = () => new Promise((resolve) => setImmediate(resolve));
function fetcher(calls = [], data = status(), parts = collections()) {
  return async (url, options) => {
    calls.push({ url: new URL(url), options });
    return Response.json(
      url.includes('CurrentStorms')
        ? data
        : parts[Number(url.match(/\/(\d)\/query/)[1]) - 5],
    );
  };
}

test('status retains official clocks, knots, source links and finite current position', () => {
  const storm = parseCycloneStatus(status(), NOW)[0];
  assert.equal(storm.advisoryNumber, '10');
  assert.equal(storm.issuedAt, TIME);
  assert.equal(storm.positionAt, TIME);
  assert.deepEqual(storm.position, { longitude: -125.8, latitude: 15.5 });
  // NHC publishes movementSpeed in mph: 12 mph is 10 kt.
  assert.deepEqual(storm.movement, { directionDegrees: 255, speedKt: 10 });
  assert.equal(storm.windKt, 25);
  assert.equal(storm.pressureHpa, 1006);
  assert.match(storm.advisoryUrl, /^https:\/\/www\.nhc\.noaa\.gov\/text\//);
  const missing = parseCycloneStatus(
    status({ intensity: '9999', pressure: null, movementSpeed: '' }),
    NOW,
  )[0];
  assert.equal(missing.windKt, null);
  assert.equal(missing.pressureHpa, null);
  assert.equal(missing.movement.speedKt, null);
  assert.equal(
    parseCycloneStatus(
      status({
        forecastAdvisory: {
          advNum: '10',
          issuance: TIME,
          url: 'https://www.nhc.noaa.gov.evil/secret',
        },
      }),
      NOW,
    )[0].advisoryUrl,
    null,
  );
});

test('malformed, duplicate, oversized, future and expired status is rejected rather than reported empty', () => {
  for (const payload of [
    {},
    { activeStorms: null },
    { activeStorms: Array(33).fill(status().activeStorms[0]) },
    { activeStorms: [...status().activeStorms, ...status().activeStorms] },
    status({ id: 'wp012026' }),
    status({ name: 'a'.repeat(81) }),
    status({ name: '<script>' }),
    status({ longitudeNumeric: Infinity }),
    status({ latitudeNumeric: 91 }),
    status({ lastUpdate: '2026-09-17T00:00:00.000Z' }),
    status({ lastUpdate: '2026-02-30T00:00:00.000Z' }),
    status({
      forecastAdvisory: { advNum: '10', issuance: '2026-09-15T03:00:00.000Z' },
    }),
  ])
    assert.throws(() => parseCycloneStatus(payload, NOW));
  assert.deepEqual(parseCycloneStatus({ activeStorms: [] }, NOW), []);
});

test('advisories published before their nominal time are accepted, far-future ones are not', () => {
  // NHC wrote the 03:00Z advisory at 02:34Z.
  const early = Date.UTC(2026, 8, 16, 2, 34);
  assert.equal(parseCycloneStatus(status(), early)[0].issuedAt, TIME);
  assert.throws(
    () => parseCycloneStatus(status(), Date.UTC(2026, 8, 16, 1, 25)),
    /invalid_cyclone_data/,
  );
});

test('advisory and position times are bounded at 90 minutes ahead and 12 hours old', () => {
  const MINUTE = 60_000;
  const at = (offsetMs) => new Date(NOW + offsetMs).toISOString();
  const fields = {
    issuedAt: (value) =>
      status({
        forecastAdvisory: {
          advNum: '010',
          issuance: value,
          url: 'https://www.nhc.noaa.gov/text/MIATCMEP5.shtml',
        },
      }),
    positionAt: (value) => status({ lastUpdate: value }),
  };
  for (const [field, payload] of Object.entries(fields)) {
    for (const offset of [90 * MINUTE, -12 * 60 * MINUTE]) {
      const [storm] = parseCycloneStatus(payload(at(offset)), NOW);
      assert.equal(storm[field], at(offset), `${field} ${offset}`);
    }
    for (const offset of [90 * MINUTE + 1, -12 * 60 * MINUTE - 1])
      assert.throws(
        () => parseCycloneStatus(payload(at(offset)), NOW),
        /invalid_cyclone_data/,
        `${field} ${offset}`,
      );
  }
});

test('coherent geometry is retained with holes/dateline while older advisory geometry is omitted', () => {
  const storms = parseCycloneStatus(status(), NOW);
  const parts = collections();
  parts[1].features[0].geometry.coordinates = [
    [179, 15],
    [-179, 16],
  ];
  parts[2].features[0].geometry.coordinates.push([
    [-126.5, 15.5],
    [-127, 15.5],
    [-126.8, 16],
    [-126.5, 15.5],
  ]);
  const good = attachCycloneGeometry(storms, parts)[0];
  assert.equal(good.geometryStatus, 'current');
  assert.equal(good.geometryAdvisoryNumber, '10');
  assert.deepEqual(good.track, parts[1].features[0].geometry);
  assert.equal(good.cone.coordinates.length, 2);
  assert.equal(good.forecastPoints[0].gustKt, null);
  assert.equal(good.forecastPoints[0].tauHours, 0);
  assert.equal(
    'validAt' in good.forecastPoints[0],
    false,
    'do not fabricate point time from advisory + tau',
  );
  const old = attachCycloneGeometry(storms, collections('9'))[0];
  assert.equal(old.geometryStatus, 'pending');
  assert.equal(old.track, null);
  assert.equal(old.cone, null);
  assert.deepEqual(old.forecastPoints, []);
  assert.deepEqual(old.position, storms[0].position);
  const mixed = collections();
  mixed[2] = collections('9')[2];
  const partial = attachCycloneGeometry(storms, mixed)[0];
  assert.equal(partial.geometryStatus, 'pending');
  assert.equal(
    partial.track,
    null,
    'a new track and old cone cannot form one advisory snapshot',
  );
});

test('geometry rejects transfer truncation, duplicate tracks, invalid coordinates and structural budgets', () => {
  const storms = parseCycloneStatus(status(), NOW);
  const mutations = [
    (p) => {
      p[0].exceededTransferLimit = true;
    },
    (p) => {
      p[0].features = Array(501).fill(p[0].features[0]);
    },
    (p) => {
      p[1].features.push(p[1].features[0]);
    },
    (p) => {
      p[0].features.push(p[0].features[0]);
    },
    (p) => {
      p[0].features[0].properties.idp_source = 'ep152026-009_5day_pts';
    },
    (p) => {
      p[1].features[0].geometry.coordinates[1] = [181, 1];
    },
    (p) => {
      p[2].features[0].geometry.coordinates[0].pop();
    },
    (p) => {
      p[1].features[0].geometry.coordinates = Array(10001).fill([0, 0]);
    },
    (p) => {
      p[1].features[0].geometry = {
        type: 'MultiLineString',
        coordinates: Array.from({ length: 3 }, () => Array(9000).fill([0, 0])),
      };
    },
    (p) => {
      p[2].features[0].geometry = {
        type: 'GeometryCollection',
        geometries: [],
      };
    },
  ];
  for (const mutate of mutations) {
    const parts = collections();
    mutate(parts);
    assert.throws(() => attachCycloneGeometry(storms, parts));
  }
});

test('dev and preview serve only fixed bounded NOAA queries, caching a complete snapshot', async () => {
  for (const preview of [false, true]) {
    const calls = [];
    const { request } = install({ fetchImpl: fetcher(calls) }, preview);
    const snapshot = body(await request());
    assert.equal(snapshot.unavailable, false);
    assert.equal(snapshot.stale, false);
    assert.match(snapshot.coverage, /not worldwide/);
    assert.equal(snapshot.storms[0].geometryStatus, 'current');
    assert.equal(snapshot.fetchedAt, NOW);
    assert.equal(calls.length, 4);
    assert.equal(
      calls[0].url.href,
      'https://www.nhc.noaa.gov/CurrentStorms.json',
    );
    for (const call of calls) assert.equal(call.options.redirect, 'error');
    for (const call of calls.slice(1)) {
      assert.equal(call.url.origin, 'https://mapservices.weather.noaa.gov');
      assert.equal(call.url.searchParams.get('outSR'), '4326');
      assert.equal(call.url.searchParams.get('f'), 'geojson');
      assert.notEqual(call.url.searchParams.get('outFields'), '*');
    }
    assert.equal(
      calls[2].url.searchParams.get('outFields'),
      'idp_source,advisnum',
    );
    assert.deepEqual(body(await request()), snapshot);
    assert.equal(calls.length, 4);
  }
});

test('query/method rejection cannot redirect or widen provider work', async () => {
  let calls = 0;
  const { request } = install({
    fetchImpl: async () => {
      calls++;
      throw new Error('unexpected');
    },
  });
  for (const url of [
    '/?url=https://evil',
    '/?storm=ep152026',
    '/other',
    '/?bbox=0,0,1,1',
  ])
    assert.equal((await request(url)).statusCode, 400);
  assert.equal((await request('/', 'POST')).statusCode, 405);
  assert.equal(calls, 0);
});

test('confirmed empty status skips GIS; broken GIS keeps honest current positions', async () => {
  const calls = [];
  const empty = install({ fetchImpl: fetcher(calls, { activeStorms: [] }) });
  assert.deepEqual(body(await empty.request()).storms, []);
  assert.equal(body(await empty.request()).unavailable, false);
  assert.equal(calls.length, 1);
  const broken = install({
    fetchImpl: async (url) =>
      url.includes('CurrentStorms')
        ? Response.json(status())
        : new Response('secret detail', { status: 503 }),
  });
  const snapshot = body(await broken.request());
  assert.equal(snapshot.unavailable, false);
  assert.equal(snapshot.storms[0].geometryStatus, 'unavailable');
  assert.equal(snapshot.storms[0].track, null);
  assert.doesNotMatch(JSON.stringify(snapshot), /secret/);
});

test('five-minute TTL, failure cooldown and age-limited last-good retain original advisory/fetch clocks', async () => {
  let clock = NOW;
  let fail = false;
  let calls = 0;
  const good = fetcher();
  const { request } = install({
    now: () => clock,
    fetchImpl: async (...args) => {
      calls++;
      if (fail) throw new Error('private');
      return good(...args);
    },
  });
  await request();
  clock += 299_000;
  await request();
  assert.equal(calls, 4);
  fail = true;
  clock += 2000;
  const stale = body(await request());
  assert.equal(stale.stale, true);
  assert.equal(stale.fetchedAt, NOW);
  assert.equal(stale.storms[0].issuedAt, TIME);
  await request();
  assert.equal(calls, 5);
  clock += 12 * 3600_000;
  const expired = body(await request());
  assert.equal(expired.unavailable, true);
  assert.deepEqual(expired.storms, []);
});

test('shared refresh survives one disconnect and aborts when its last consumer leaves', async () => {
  let release;
  let signal;
  const good = fetcher();
  const { begin } = install({
    fetchImpl: async (url, options) => {
      if (url.includes('CurrentStorms')) {
        signal = options.signal;
        await new Promise((resolve, reject) => {
          release = resolve;
          signal.addEventListener('abort', () => reject(new Error('aborted')), {
            once: true,
          });
        });
      }
      return good(url, options);
    },
  });
  const a = begin();
  const b = begin();
  await nextTurn();
  a.res.emit('close');
  await a.done;
  assert.equal(signal.aborted, false);
  assert.equal(a.res.body, undefined);
  release();
  assert.equal(body(await b.done).unavailable, false);
  let calls = 0;
  const cancel = install({
    fetchImpl: async (url, options) => {
      calls++;
      if (calls > 1) return good(url, options);
      signal = options.signal;
      return new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(new Error('aborted')), {
          once: true,
        }),
      );
    },
  });
  const c = cancel.begin();
  await nextTurn();
  c.res.emit('close');
  await c.done;
  assert.equal(signal.aborted, true);
  assert.equal(
    body(await cancel.request()).unavailable,
    false,
    'cancellation does not impose upstream failure cooldown',
  );
});

test('stream caps and whole refresh deadline cancel oversized or stalled response bodies', async () => {
  for (const stalled of [false, true]) {
    let cancelled = false;
    const { request } = install({
      timeoutMs: 15,
      fetchImpl: async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array(stalled ? 4 : 128 * 1024 + 1));
            },
            cancel() {
              cancelled = true;
            },
          }),
        ),
    });
    const snapshot = body(await request());
    assert.equal(snapshot.unavailable, true);
    assert.equal(cancelled, true);
  }
});

test('shared refresh caps waiting consumers and rejects redirects without exposing upstream errors', async () => {
  let release;
  const good = fetcher();
  const { request } = install({
    fetchImpl: async (url, options) => {
      if (url.includes('CurrentStorms'))
        await new Promise((resolve) => {
          release = resolve;
        });
      return good(url, options);
    },
  });
  const waiting = Array.from({ length: 32 }, () => request());
  await nextTurn();
  assert.equal((await request()).statusCode, 429);
  release();
  assert.ok((await Promise.all(waiting)).every((r) => r.statusCode === 200));
  const redirected = install({
    fetchImpl: async () =>
      new Response('private', {
        status: 302,
        headers: { Location: 'http://127.0.0.1/' },
      }),
  });
  assert.equal(body(await redirected.request()).unavailable, true);
});

test('JTWC warning parses the live BERTRAND bulletin: id, basin, winds, pressure, forecast track, no cone', () => {
  const storm = parseJtwcWarning(BERTRAND, JTWC_NOW);
  assert.equal(storm.id, 'sh052026');
  assert.equal(storm.name, 'BERTRAND');
  assert.equal(storm.classification, 'TC');
  assert.equal(storm.basin, 'SH');
  assert.deepEqual(storm.position, { longitude: 83.3, latitude: -4.6 });
  assert.equal(storm.positionAt, '2026-12-07T06:00:00.000Z');
  assert.equal(storm.issuedAt, '2026-12-07T09:00:00.000Z');
  assert.equal(storm.advisoryNumber, '10');
  assert.equal(storm.windKt, 110);
  assert.equal(storm.pressureHpa, 948);
  assert.deepEqual(storm.movement, {
    directionDegrees: 225,
    speedKt: 1,
  });
  assert.equal(
    storm.advisoryUrl,
    'https://tgftp.nws.noaa.gov/data/raw/wt/wtxs31.pgtw..txt',
  );
  assert.equal(storm.outlookUrl, null);
  assert.equal(storm.geometryStatus, 'track');
  assert.equal(storm.geometryAdvisoryNumber, '10');
  assert.deepEqual(
    storm.forecastPoints.map((point) => point.tauHours),
    [12, 24, 36, 48, 60, 72, 96, 120],
  );
  assert.deepEqual(storm.forecastPoints[0], {
    position: { longitude: 82.7, latitude: -5.2 },
    tauHours: 12,
    windKt: 110,
    gustKt: 135,
  });
  assert.deepEqual(storm.forecastPoints.at(-1), {
    position: { longitude: 73.4, latitude: -11.7 },
    tauHours: 120,
    windKt: 125,
    gustKt: 150,
  });
  assert.equal(storm.track.type, 'LineString');
  assert.equal(storm.track.coordinates.length, 9);
  assert.deepEqual(storm.track.coordinates[0], [83.3, -4.6]);
  assert.deepEqual(storm.track.coordinates.at(-1), [73.4, -11.7]);
  assert.equal(storm.cone, null);
});

test('JTWC final warnings, formation alerts, stale and mismatched bulletins are rejected, never reported empty', () => {
  assert.throws(() => parseJtwcWarning(XAVIER_FINAL, JTWC_NOW));
  assert.throws(() =>
    parseJtwcWarning(
      'WTPN21 PGTW 062100\nSUBJ/TROPICAL CYCLONE FORMATION ALERT (INVEST 92W)//\nNNNN\n',
      JTWC_NOW,
    ),
  );
  // BERTRAND is 36 h old two days later: a live storm warns every 6 h.
  assert.throws(() =>
    parseJtwcWarning(BERTRAND, JTWC_NOW + 40 * 3600_000),
  );
  // Bulletin prefix must match the storm's basin letter: WTXS is S, not W.
  assert.throws(() =>
    parseJtwcWarning(BERTRAND.replace('WTXS31', 'WTPN31'), JTWC_NOW),
  );
  // A forecast valid time that is not position + tau is a mis-parse.
  assert.throws(() =>
    parseJtwcWarning(
      BERTRAND.replace('071800Z --- 5.2S 82.7E', '071900Z --- 5.2S 82.7E'),
      JTWC_NOW,
    ),
  );
  // An unnamed numbered system keeps its designator as the name.
  const unnamed = parseJtwcWarning(
    BERTRAND.replace('05S (BERTRAND)', '05S'),
    JTWC_NOW,
  );
  assert.equal(unnamed.name, '05S');
  assert.equal(unnamed.id, 'sh052026');
});

test('JTWC listing keeps only current warning bulletins with their issue times', () => {
  const listing = [
    '<tr><td><a href="wtxs31.pgtw..txt">wtxs31.pgtw..txt</a></td><td align="right">07-Dec-2026 07:52  </td><td align="right">8.2K</td></tr>',
    '<tr><td><a href="wtps31.pgtw..txt">wtps31.pgtw..txt</a></td><td align="right">05-Dec-2026 02:12  </td><td align="right">2.4K</td></tr>',
    '<tr><td><a href="wtpn21.pgtw..txt">wtpn21.pgtw..txt</a></td><td align="right">06-Dec-2026 21:16  </td><td align="right">1.1K</td></tr>',
    '<tr><td><a href="wtxs51.pgtw..txt">wtxs51.pgtw..txt</a></td><td align="right">07-Dec-2026 07:52  </td><td align="right">11.3K</td></tr>',
    '<tr><td><a href="wtio22.pgtw..txt">wtio22.pgtw..txt</a></td><td align="right">10-Nov-2018 03:02  </td><td align="right">1.6K</td></tr>',
  ].join('\n');
  const rows = parseJtwcListing(listing);
  assert.deepEqual(
    rows.map((row) => row.name),
    ['wtxs31.pgtw..txt', 'wtps31.pgtw..txt'],
    'formation alerts (21/22) and reasoning (51) are not warnings',
  );
  assert.equal(
    rows[0].modifiedAt,
    Date.UTC(2026, 11, 7, 7, 52),
  );
  assert.throws(() => parseJtwcListing(null));
});

function jtwcFetcher({ listingFails = false } = {}) {
  // NHC status dated to JTWC_NOW so the same install can serve both sources.
  const era = status({
    lastUpdate: '2026-12-07T09:00:00.000Z',
    forecastAdvisory: {
      advNum: '010',
      issuance: '2026-12-07T09:00:00.000Z',
      url: 'https://www.nhc.noaa.gov/text/MIATCMEP5.shtml',
    },
  });
  return async (url) => {
    if (url === 'https://tgftp.nws.noaa.gov/data/raw/wt/') {
      if (listingFails) throw new Error('listing down');
      return new Response(
        '<tr><td><a href="wtxs31.pgtw..txt">wtxs31.pgtw..txt</a></td><td align="right">07-Dec-2026 07:52  </td><td align="right">8.2K</td></tr>' +
          '<tr><td><a href="wtps31.pgtw..txt">wtps31.pgtw..txt</a></td><td align="right">05-Dec-2026 02:12  </td><td align="right">2.4K</td></tr>',
        { headers: { 'Content-Type': 'text/html' } },
      );
    }
    if (url.endsWith('wtxs31.pgtw..txt'))
      return new Response(BERTRAND, {
        headers: { 'Content-Type': 'text/plain' },
      });
    if (url.endsWith('wtps31.pgtw..txt'))
      return new Response(XAVIER_FINAL, {
        headers: { 'Content-Type': 'text/plain' },
      });
    if (url.includes('tgftp.nws.noaa.gov'))
      return new Response('Not Found', { status: 404 });
    if (url.includes('CurrentStorms')) return Response.json(era);
    return Response.json(
      collections()[Number(url.match(/\/(\d)\/query/)[1]) - 5],
    );
  };
}

test('JTWC source serves the TGFTP mirror alongside NHC and rejects unknown sources', async () => {
  for (const preview of [false, true]) {
    const calls = [];
    const { request } = install(
      {
        now: () => JTWC_NOW,
        fetchImpl: async (url, options) => {
          calls.push(url);
          return jtwcFetcher()(url, options);
        },
      },
      preview,
    );
    const jtwc = body(await request('/?source=jtwc'));
    assert.equal(jtwc.unavailable, false);
    assert.equal(jtwc.stale, false);
    assert.equal(jtwc.source, 'JTWC');
    assert.equal(jtwc.sourceKey, 'jtwc');
    assert.match(jtwc.coverage, /JTWC warnings, no uncertainty cone/);
    assert.equal(jtwc.storms.length, 1);
    assert.equal(jtwc.storms[0].id, 'sh052026');
    assert.equal(jtwc.storms[0].name, 'BERTRAND');
    assert.equal(jtwc.storms[0].geometryStatus, 'track');
    assert.equal(jtwc.storms[0].track.type, 'LineString');
    assert.equal(jtwc.storms[0].cone, null);
    assert.equal(jtwc.fetchedAt, JTWC_NOW);
    // The final warning is skipped, not reported as a second storm.
    assert.ok(calls.some((url) => url.includes('tgftp.nws.noaa.gov')));
    const nhc = body(await request());
    assert.equal(nhc.source, 'NOAA NHC / CPHC');
    assert.equal(nhc.storms[0].geometryStatus, 'current');
    assert.equal((await request('/?source=foo')).statusCode, 400);
    assert.equal((await request('/?source=jtwc&storm=sh052026')).statusCode, 400);
  }
});

test('JTWC listing failure falls back to the fixed candidate list', async () => {
  const { request } = install({
    now: () => JTWC_NOW,
    fetchImpl: jtwcFetcher({ listingFails: true }),
  });
  const snapshot = body(await request('/?source=jtwc'));
  assert.equal(snapshot.unavailable, false);
  assert.equal(snapshot.storms.length, 1);
  assert.equal(snapshot.storms[0].id, 'sh052026');
});

test('JTWC upstream failure is unavailable, not an empty ocean', async () => {
  const { request } = install({
    now: () => JTWC_NOW,
    fetchImpl: async (url) =>
      url.includes('tgftp.nws.noaa.gov')
        ? new Response('down', { status: 503 })
        : Response.json(status()),
  });
  const snapshot = body(await request('/?source=jtwc'));
  assert.equal(snapshot.unavailable, true);
  assert.deepEqual(snapshot.storms, []);
  assert.equal(snapshot.source, 'JTWC');
});
