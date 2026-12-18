import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchRegionalNews } from './news.js';

// Stubbed GDELT responses only — these tests NEVER call
// api.gdeltproject.org. The stub fetch answers instead of the network,
// and the stub wait resolves immediately, so retries cost no wall time.

const GDELT_BODY = {
  articles: [
    {
      title: 'Regional update',
      url: 'https://news.example/one',
      domain: 'news.example',
      seendate: '20261210T051500Z',
      sourcecountry: 'United Kingdom',
    },
    {
      title: 'Second story',
      url: 'https://news.example/two',
      domain: 'news.example',
      seendate: '20261210T040000Z',
    },
  ],
};

const PLACE = { locality: null, region: 'Great Britain', country: null };

function stubFetch(responses) {
  const calls = [];
  let index = 0;
  const fetchJson = async (url, options) => {
    calls.push({ url, options });
    const next = responses[Math.min(index, responses.length - 1)];
    index += 1;
    if (next instanceof Error) throw next;
    return next;
  };
  return { fetchJson, calls };
}

function stubWait() {
  const delays = [];
  const wait = async (ms) => {
    delays.push(ms);
  };
  return { wait, delays };
}

test('returns ready articles from the first GDELT attempt', async () => {
  const { fetchJson, calls } = stubFetch([GDELT_BODY]);
  const { wait } = stubWait();
  const result = await fetchRegionalNews(PLACE, { fetchJson, wait });
  assert.equal(result.status, 'ready');
  assert.equal(result.source, 'GDELT Project');
  assert.equal(result.query, 'Great Britain');
  assert.equal(result.articles.length, 2);
  assert.equal(result.articles[0].title, 'Regional update');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].options.timeoutMs, 30_000);
  assert.match(calls[0].url, /api\.gdeltproject\.org\/api\/v2\/doc\/doc/);
  assert.match(calls[0].url, /query=%22Great\+Britain%22/);
});

test('retries after a 429 and succeeds on the second attempt', async () => {
  const { fetchJson, calls } = stubFetch([
    new Error('Upstream returned 429'),
    GDELT_BODY,
  ]);
  const { wait, delays } = stubWait();
  const result = await fetchRegionalNews(PLACE, { fetchJson, wait });
  assert.equal(result.status, 'ready');
  assert.equal(result.articles.length, 2);
  assert.equal(calls.length, 2);
  assert.deepEqual(delays, [6_000]);
});

test('retries after a timeout abort and succeeds', async () => {
  const abort = new Error('The operation was aborted');
  abort.name = 'AbortError';
  const { fetchJson, calls } = stubFetch([abort, GDELT_BODY]);
  const { wait, delays } = stubWait();
  const result = await fetchRegionalNews(PLACE, { fetchJson, wait });
  assert.equal(result.status, 'ready');
  assert.equal(calls.length, 2);
  assert.deepEqual(delays, [6_000]);
});

test('gives up after three 429s and reports unavailable', async () => {
  const { fetchJson, calls } = stubFetch([new Error('Upstream returned 429')]);
  const { wait, delays } = stubWait();
  const result = await fetchRegionalNews(PLACE, { fetchJson, wait });
  assert.equal(result.status, 'unavailable');
  assert.equal(result.source, null);
  assert.deepEqual(result.articles, []);
  assert.equal(calls.length, 3);
  assert.deepEqual(delays, [6_000, 12_000]);
});

test('does not retry a non-retryable failure', async () => {
  const { fetchJson, calls } = stubFetch([
    new Error('Upstream returned 400'),
  ]);
  const { wait, delays } = stubWait();
  const result = await fetchRegionalNews(PLACE, { fetchJson, wait });
  assert.equal(result.status, 'unavailable');
  assert.equal(calls.length, 1);
  assert.deepEqual(delays, []);
});

test('returns unavailable with no place query and makes no request', async () => {
  const { fetchJson, calls } = stubFetch([GDELT_BODY]);
  const { wait } = stubWait();
  const result = await fetchRegionalNews(null, { fetchJson, wait });
  assert.equal(result.status, 'unavailable');
  assert.equal(result.query, null);
  assert.equal(calls.length, 0);
});
