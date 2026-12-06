import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WINDY_REGIONS,
  mapWindyWebcam,
  mapWindyWebcams,
  osintWebcamsProxy,
} from './osint-webcams.js';

// A realistic Windy v3 list payload (shape per the v3 client reference:
// api.windy.com/webcams/api/v3, include=location,images,urls). Titles
// and coordinates are real public places; image/page URLs are
// placeholders — the mapping only checks they pass through, and no
// live Windy call is ever made here (this VM's egress denies
// api.windy.com; see cctv-windy-build/NOTES.md).
const CANNED = {
  total: 873,
  has_more: true,
  webcams: [
    {
      webcamId: 1515017464,
      title: 'London: Trafalgar Square',
      status: 'active',
      viewCount: 123456,
      location: {
        latitude: 51.508,
        longitude: -0.128,
        city: 'London',
        country: 'United Kingdom',
      },
      images: {
        current: { url: 'https://img.example/current/1515017464.jpg' },
      },
      urls: { detail: 'https://www.windy.com/webcams/1515017464' },
    },
    {
      webcamId: 1515017001,
      title: 'London: Abbey Road',
      status: 'active',
      location: {
        latitude: 51.5321,
        longitude: -0.1774,
        city: 'London',
        country: 'United Kingdom',
      },
      images: {
        current: { preview: 'https://img.example/preview/1515017001.jpg' },
      },
      urls: { detail: 'https://www.windy.com/webcams/1515017001' },
    },
    {
      webcamId: 1515017999,
      title: 'Closed camera',
      status: 'inactive',
      location: { latitude: 51.5, longitude: -0.12, city: 'London' },
    },
    {
      webcamId: 1515018000,
      title: '',
      status: 'active',
      location: { latitude: 51.5, longitude: -0.12, city: 'London' },
    },
    {
      webcamId: 1515018001,
      title: 'No position',
      status: 'active',
      location: { city: 'London' },
    },
  ],
};

function captureHandler() {
  let handler;
  osintWebcamsProxy().configureServer({
    middlewares: {
      use(_route, fn) {
        handler = fn;
      },
    },
  });
  return handler;
}

function mockReq({ url, method }) {
  return { url, method };
}

function mockRes() {
  return {
    status: null,
    headers: null,
    body: null,
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    end(body) {
      this.body = body;
    },
  };
}

async function callHandler(handler, opts) {
  const res = mockRes();
  await handler(mockReq(opts), res);
  return { status: res.status, body: res.body ? JSON.parse(res.body) : null };
}

test('Windy regions are London and Reading only, with fixed coordinates', () => {
  assert.deepEqual(Object.keys(WINDY_REGIONS).sort(), ['london', 'reading']);
  assert.deepEqual(WINDY_REGIONS.london, { lat: 51.5074, lon: -0.1278, radius: 50 });
  assert.deepEqual(WINDY_REGIONS.reading, { lat: 51.4543, lon: -0.9781, radius: 50 });
});

test('mapWindyWebcam maps a full entry and falls back to preview image', () => {
  assert.deepEqual(mapWindyWebcam(CANNED.webcams[0]), {
    id: '1515017464',
    title: 'London: Trafalgar Square',
    city: 'London',
    country: 'United Kingdom',
    lat: 51.508,
    lon: -0.128,
    imageUrl: 'https://img.example/current/1515017464.jpg',
    pageUrl: 'https://www.windy.com/webcams/1515017464',
  });
  const second = mapWindyWebcam(CANNED.webcams[1]);
  assert.equal(second.imageUrl, 'https://img.example/preview/1515017001.jpg');
  assert.equal(second.city, 'London');
});

test('mapWindyWebcam drops inactive, untitled and position-less entries', () => {
  assert.equal(mapWindyWebcam(CANNED.webcams[2]), null);
  assert.equal(mapWindyWebcam(CANNED.webcams[3]), null);
  assert.equal(mapWindyWebcam(CANNED.webcams[4]), null);
  assert.equal(mapWindyWebcam(null), null);
  assert.equal(mapWindyWebcam('nope'), null);
});

test('mapWindyWebcams keeps the API total and caps at 50', () => {
  const mapped = mapWindyWebcams(CANNED);
  assert.equal(mapped.total, 873);
  assert.equal(mapped.cameras.length, 2);
  assert.deepEqual(mapWindyWebcams(null), { total: 0, cameras: [] });
  assert.deepEqual(mapWindyWebcams({ total: 5, webcams: 'nope' }), {
    total: 5,
    cameras: [],
  });
  const many = {
    total: 900,
    webcams: Array.from({ length: 60 }, (_, i) => ({
      webcamId: 1000 + i,
      title: `Cam ${i}`,
      status: 'active',
      location: { latitude: 51.5, longitude: -0.12 },
    })),
  };
  assert.equal(mapWindyWebcams(many).cameras.length, 50);
});

test('webcams provider still serves the curated list at the base path', async () => {
  const handler = captureHandler();
  const res = await callHandler(handler, { url: '/', method: 'GET' });
  assert.equal(res.status, 200);
  assert.equal(res.body.cameras.length, 9);
  assert.equal(res.body.cameras[0].id, 'times-square');
});

test('webcams provider rejects bad regions and wrong methods', async () => {
  const handler = captureHandler();
  const missing = await callHandler(handler, {
    url: '/windy',
    method: 'GET',
  });
  assert.equal(missing.status, 400);
  assert.equal(missing.body.error, 'invalid_region');
  const unknown = await callHandler(handler, {
    url: '/windy?region=paris',
    method: 'GET',
  });
  assert.equal(unknown.status, 400);
  assert.equal(unknown.body.error, 'invalid_region');
  const post = await callHandler(handler, { url: '/', method: 'POST' });
  assert.equal(post.status, 405);
  assert.equal(post.body.error, 'method_not_allowed');
  const unknownPath = await callHandler(handler, {
    url: '/nope',
    method: 'GET',
  });
  assert.equal(unknownPath.status, 404);
  assert.equal(unknownPath.body.error, 'not_found');
});

test('webcams provider returns 503 when no Windy key is configured', async () => {
  const handler = captureHandler();
  const saved = process.env.WINDY_API_KEY;
  delete process.env.WINDY_API_KEY;
  try {
    const res = await callHandler(handler, {
      url: '/windy?region=london',
      method: 'GET',
    });
    assert.equal(res.status, 503);
    assert.equal(res.body.error, 'windy_unavailable');
  } finally {
    if (saved !== undefined) process.env.WINDY_API_KEY = saved;
  }
});

test('webcams provider maps a stubbed Windy response and never leaks the key', async () => {
  const handler = captureHandler();
  const savedKey = process.env.WINDY_API_KEY;
  const savedFetch = globalThis.fetch;
  process.env.WINDY_API_KEY = 'test-key';
  let seenUrl = null;
  let seenHeaders = null;
  globalThis.fetch = async (url, options) => {
    seenUrl = String(url);
    seenHeaders = options?.headers ?? null;
    return {
      ok: true,
      json: async () => CANNED,
    };
  };
  try {
    const res = await callHandler(handler, {
      url: '/windy?region=london',
      method: 'GET',
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.region, 'london');
    assert.equal(res.body.total, 873);
    assert.equal(res.body.shown, 2);
    assert.equal(res.body.cameras[0].title, 'London: Trafalgar Square');
    assert.equal(typeof res.body.fetchedAt, 'string');
    assert.ok(seenUrl.includes('nearby=51.5074,-0.1278,50'));
    assert.ok(seenUrl.includes('limit=50'));
    assert.ok(seenUrl.includes('include=location,images,urls'));
    assert.equal(seenHeaders?.['x-windy-api-key'], 'test-key');
    assert.ok(!JSON.stringify(res.body).includes('test-key'));
  } finally {
    globalThis.fetch = savedFetch;
    if (savedKey !== undefined) process.env.WINDY_API_KEY = savedKey;
    else delete process.env.WINDY_API_KEY;
  }
});

test('webcams provider returns 503 when Windy answers with an error', async () => {
  const handler = captureHandler();
  const savedKey = process.env.WINDY_API_KEY;
  const savedFetch = globalThis.fetch;
  process.env.WINDY_API_KEY = 'test-key';
  globalThis.fetch = async () => ({ ok: false, status: 429 });
  try {
    const res = await callHandler(handler, {
      url: '/windy?region=reading',
      method: 'GET',
    });
    assert.equal(res.status, 503);
    assert.equal(res.body.error, 'windy_unavailable');
  } finally {
    globalThis.fetch = savedFetch;
    if (savedKey !== undefined) process.env.WINDY_API_KEY = savedKey;
    else delete process.env.WINDY_API_KEY;
  }
});
