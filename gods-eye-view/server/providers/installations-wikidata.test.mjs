import { test } from 'node:test';
import assert from 'node:assert/strict';

import { installationsWikidataProxy } from './installations-wikidata.js';

// Stubbed SPARQL only — these tests NEVER call query.wikidata.org.

const SPARQL_BODY = {
  results: {
    bindings: [
      {
        item: { value: 'http://www.wikidata.org/entity/Q1' },
        itemLabel: { value: 'Horse Guards' },
        baseClassLabel: { value: 'barracks' },
        countryLabel: { value: 'United Kingdom' },
        coord: { value: 'Point(-0.127222 51.5047)' },
      },
      {
        item: { value: 'http://www.wikidata.org/entity/Q2' },
        itemLabel: { value: 'RAF Test' },
        baseClassLabel: { value: 'air base' },
        countryLabel: { value: 'United Kingdom' },
        coord: { value: 'Point(0.1 51.5)' },
      },
    ],
  },
};

function captureHandler(fetchImpl) {
  let handler;
  installationsWikidataProxy({ fetchImpl }).configureServer({
    middlewares: {
      use(_route, fn) {
        handler = fn;
      },
    },
  });
  return handler;
}

function mockRes() {
  return {
    status: null,
    headers: null,
    body: null,
    destroyed: false,
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    end(body) {
      this.body = body;
    },
  };
}

async function callHandler(handler, url, method = 'GET') {
  const res = mockRes();
  await handler({ method, url }, res);
  return { status: res.status, body: res.body ? JSON.parse(res.body) : null };
}

function stubFetch(body, status = 200) {
  let calls = 0;
  const fetchImpl = async (url) => {
    calls += 1;
    assert.ok(
      String(url).startsWith('https://query.wikidata.org/sparql?'),
      url,
    );
    assert.ok(String(url).includes('Q245016'), 'query carries the base classes');
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get: () => null },
      body: {
        getReader() {
          const bytes = new TextEncoder().encode(JSON.stringify(body));
          let done = false;
          return {
            async read() {
              if (done) return { done: true, value: undefined };
              done = true;
              return { done: false, value: bytes };
            },
            releaseLock() {},
            cancel: async () => {},
          };
        },
      },
    };
  };
  return { fetchImpl, calls: () => calls };
}

test('returns normalized bases with type + country for a viewport bbox', async () => {
  const stub = stubFetch(SPARQL_BODY);
  const handler = captureHandler(stub.fetchImpl);
  const { status, body } = await callHandler(
    handler,
    '/?south=50.5&west=-2&north=51.7&east=1.5',
  );
  assert.equal(status, 200);
  assert.equal(body.count, 2);
  assert.equal(body.bases[0].name, 'Horse Guards');
  assert.equal(body.bases[0].type, 'army');
  assert.equal(body.bases[0].country, 'United Kingdom');
  assert.equal(body.bases[1].type, 'airbase');
  assert.equal(body.source, 'Wikidata SPARQL');
  assert.equal(stub.calls(), 1);
});

test('second identical bbox is served from cache, not refetched', async () => {
  const stub = stubFetch(SPARQL_BODY);
  const handler = captureHandler(stub.fetchImpl);
  await callHandler(handler, '/?south=50.5&west=-2&north=51.7&east=1.5');
  const { status } = await callHandler(
    handler,
    '/?south=50.5&west=-2&north=51.7&east=1.5',
  );
  assert.equal(status, 200);
  assert.equal(stub.calls(), 1);
});

test('rejects a missing box, a wide box and a non-GET method', async () => {
  const stub = stubFetch(SPARQL_BODY);
  const handler = captureHandler(stub.fetchImpl);
  const missing = await callHandler(handler, '/?south=50.5&west=-2');
  assert.equal(missing.status, 400);
  assert.equal(missing.body.error, 'invalid_box');
  const wide = await callHandler(
    handler,
    '/?south=0&west=-20&north=20&east=20',
  );
  assert.equal(wide.status, 400);
  const post = await callHandler(
    handler,
    '/?south=50.5&west=-2&north=51.7&east=1.5',
    'POST',
  );
  assert.equal(post.status, 405);
  assert.equal(stub.calls(), 0);
});

test('upstream failure is a 502 on a fresh box', async () => {
  const failing = stubFetch({}, 500);
  const handler = captureHandler(failing.fetchImpl);
  const fresh = await callHandler(
    handler,
    '/?south=40&west=0&north=41&east=1',
  );
  assert.equal(fresh.status, 502);
  assert.equal(fresh.body.error, 'wikidata_unavailable');
});
