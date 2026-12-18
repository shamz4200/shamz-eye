import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  osintReverseImageProxy,
  mapVisionWebDetection,
  mapSauceNaoResults,
  isPublicImageUrl,
  readVisionUsage,
  incrementVisionUsage,
} from './osint-reverse-image.js';

// No live key in any test: Vision + SauceNAO are stubbed at fetch, keys
// are fake strings set on process.env for the duration of one test only,
// and the usage counter is backed up + restored around every test that
// touches it (the counter file is real state, like the jobs dir).
const JOBS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/jobs',
);
const TMP_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/tmp',
);
const USAGE_FILE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/vision-usage.json',
);

function captureHandler() {
  let handler;
  osintReverseImageProxy().configureServer({
    middlewares: {
      use(_route, fn) {
        handler = fn;
      },
    },
  });
  return handler;
}

function mockReq({ url, method, body = '' }) {
  const chunks = body ? [Buffer.from(body, 'utf8')] : [];
  return {
    url,
    method,
    async *[Symbol.asyncIterator]() {
      yield* chunks;
    },
  };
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

async function pollJob(handler, id, { timeoutMs = 10000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const { body } = await callHandler(handler, { url: `/${id}`, method: 'GET' });
    if (body?.job && body.job.status !== 'running') return body.job;
    if (Date.now() > deadline) throw new Error(`job ${id} still running after ${timeoutMs}ms`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

async function cleanupJob(id) {
  await rm(path.join(JOBS_DIR, id), { recursive: true, force: true });
}

// Real-shaped Vision WEB_DETECTION payload (fields as the API returns).
const VISION_OK = {
  responses: [
    {
      webDetection: {
        pagesWithMatchingImages: [
          { url: 'https://example.com/page1', pageTitle: 'Example Page' },
          { url: 'https://example.org/page2', pageTitle: 'Second Page' },
        ],
        visuallySimilarImages: [
          { url: 'https://cdn.example.com/sim1.jpg' },
          { url: 'https://cdn.example.com/sim2.jpg' },
        ],
        bestGuessLabels: [{ label: 'golden logo', languageCode: 'en' }],
      },
    },
  ],
};

// Real-shaped SauceNAO payload (output_type=2).
const SAUCENAO_OK = {
  header: { status: 0 },
  results: [
    {
      header: { similarity: '92.5', thumbnail: 'https://saucenao.com/thumb1.jpg' },
      data: { ext_urls: ['https://www.pixiv.net/artworks/123'], title: 'Test Art' },
    },
    {
      header: { similarity: '61.0', thumbnail: '' },
      data: { ext_urls: ['https://danbooru.donmai.us/posts/456'], source: 'danbooru' },
    },
  ],
};

const TINY_PNG = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64')}`;

function stubFetch({ vision = VISION_OK, visionStatus = 200, saucenao = SAUCENAO_OK, saucenaoStatus = 200 } = {}) {
  const calls = [];
  const stub = async (url, options) => {
    calls.push({ url, options });
    if (String(url).startsWith('https://vision.googleapis.com/')) {
      return {
        ok: visionStatus >= 200 && visionStatus < 300,
        status: visionStatus,
        json: async () => vision,
      };
    }
    if (String(url).startsWith('https://saucenao.com/')) {
      return {
        ok: saucenaoStatus >= 200 && saucenaoStatus < 300,
        status: saucenaoStatus,
        json: async () => saucenao,
      };
    }
    throw new Error(`unexpected fetch: ${url}`);
  };
  stub.calls = calls;
  return stub;
}

function withEnv(t, entries) {
  const previous = {};
  for (const [key, value] of Object.entries(entries)) {
    previous[key] = process.env[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

async function withUsage(t, usage) {
  let backup = null;
  let hadFile = false;
  try {
    backup = await readFile(USAGE_FILE, 'utf8');
    hadFile = true;
  } catch {
    // No counter file yet.
  }
  t.after(async () => {
    if (hadFile) await writeFile(USAGE_FILE, backup);
    else await rm(USAGE_FILE, { force: true });
  });
  if (usage === null) {
    await rm(USAGE_FILE, { force: true });
  } else {
    await mkdir(path.dirname(USAGE_FILE), { recursive: true });
    await writeFile(USAGE_FILE, JSON.stringify(usage));
  }
}

function withFetch(t, stub) {
  const previous = globalThis.fetch;
  globalThis.fetch = stub;
  t.after(() => {
    globalThis.fetch = previous;
  });
}

test('Vision mapping: pages first, then similar images, labels kept, capped and deduped', () => {
  const { matches, labels } = mapVisionWebDetection(VISION_OK.responses[0].webDetection);
  assert.deepEqual(
    matches.map((m) => [m.engine, m.kind, m.pageUrl ?? m.imageUrl]),
    [
      ['vision', 'page', 'https://example.com/page1'],
      ['vision', 'page', 'https://example.org/page2'],
      ['vision', 'similar', 'https://cdn.example.com/sim1.jpg'],
      ['vision', 'similar', 'https://cdn.example.com/sim2.jpg'],
    ],
  );
  assert.equal(matches[0].pageTitle, 'Example Page');
  assert.deepEqual(labels, ['golden logo']);
  // Duplicates collapse; non-http(s) URLs are dropped; the cap holds.
  const dupes = mapVisionWebDetection({
    pagesWithMatchingImages: [
      { url: 'https://example.com/a', pageTitle: 'A' },
      { url: 'https://example.com/a', pageTitle: 'A again' },
      { url: 'ftp://example.com/b' },
    ],
    visuallySimilarImages: Array.from({ length: 60 }, (_, i) => ({
      url: `https://cdn.example.com/s${i}.jpg`,
    })),
  });
  assert.equal(dupes.matches.length, 50);
  assert.equal(dupes.matches[0].pageUrl, 'https://example.com/a');
  assert.deepEqual(mapVisionWebDetection(null), { matches: [], labels: [] });
});

test('SauceNAO mapping: similarity scores, best first, source page + title', () => {
  const matches = mapSauceNaoResults(SAUCENAO_OK);
  assert.equal(matches.length, 2);
  assert.equal(matches[0].engine, 'saucenao');
  assert.equal(matches[0].similarity, 92.5);
  assert.equal(matches[0].pageUrl, 'https://www.pixiv.net/artworks/123');
  assert.equal(matches[0].pageTitle, 'Test Art');
  assert.equal(matches[1].pageTitle, 'danbooru');
  assert.deepEqual(mapSauceNaoResults({ results: [] }), []);
  assert.deepEqual(mapSauceNaoResults(null), []);
});

test('SSRF guard: public IP literal passes, private ranges and localhost do not', async () => {
  const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];
  assert.equal(await isPublicImageUrl('https://93.184.216.34/image.jpg'), true);
  assert.equal(await isPublicImageUrl('http://192.168.1.1/x.jpg'), false);
  assert.equal(await isPublicImageUrl('http://10.0.0.5/x.jpg'), false);
  assert.equal(await isPublicImageUrl('http://127.0.0.1/x.jpg'), false);
  assert.equal(await isPublicImageUrl('http://localhost/x.jpg'), false);
  assert.equal(await isPublicImageUrl('http://[::1]/x.jpg'), false);
  assert.equal(await isPublicImageUrl('ftp://93.184.216.34/x.jpg'), false);
  assert.equal(await isPublicImageUrl('https://user:pass@93.184.216.34/x.jpg'), false);
  assert.equal(await isPublicImageUrl('not a url'), false);
  assert.equal(
    await isPublicImageUrl('https://example.com/x.jpg', { lookup: publicLookup }),
    true,
  );
  assert.equal(
    await isPublicImageUrl('https://example.com/x.jpg', {
      lookup: async () => [{ address: '10.1.2.3', family: 4 }],
    }),
    false,
  );
  assert.equal(
    await isPublicImageUrl('https://example.com/x.jpg', {
      lookup: async () => {
        throw new Error('dns fail');
      },
    }),
    false,
  );
});

test('validation: bad JSON, missing/duplicate input, bad MIME, oversize image', async (t) => {
  const handler = captureHandler();
  withEnv(t, { GOOGLE_VISION_API_KEY: 'test-vision-key', SAUCENAO_API_KEY: undefined });
  assert.deepEqual(
    await callHandler(handler, { url: '/', method: 'POST', body: '{nope' }),
    { status: 400, body: { error: 'invalid_json' } },
  );
  assert.deepEqual(
    await callHandler(handler, { url: '/', method: 'POST', body: '{}' }),
    { status: 400, body: { error: 'invalid_image' } },
  );
  assert.deepEqual(
    await callHandler(handler, {
      url: '/',
      method: 'POST',
      body: JSON.stringify({ image: TINY_PNG, image_url: 'https://93.184.216.34/x.jpg' }),
    }),
    { status: 400, body: { error: 'invalid_image' } },
  );
  assert.deepEqual(
    await callHandler(handler, {
      url: '/',
      method: 'POST',
      body: JSON.stringify({ image: 'data:image/gif;base64,R0lGODdh' }),
    }),
    { status: 400, body: { error: 'unsupported_image_type' } },
  );
  const big = Buffer.alloc(10 * 1024 * 1024 + 1, 7).toString('base64');
  assert.deepEqual(
    await callHandler(handler, {
      url: '/',
      method: 'POST',
      body: JSON.stringify({ image: `data:image/png;base64,${big}` }),
    }),
    { status: 413, body: { error: 'image_too_large' } },
  );
  assert.deepEqual(
    await callHandler(handler, {
      url: '/',
      method: 'POST',
      body: JSON.stringify({ image_url: 'http://192.168.1.1/x.jpg' }),
    }),
    { status: 400, body: { error: 'image_url_not_public' } },
  );
});

test('keyless POST returns 503 vision_unavailable and never calls an upstream', async (t) => {
  const handler = captureHandler();
  withEnv(t, { GOOGLE_VISION_API_KEY: undefined, SAUCENAO_API_KEY: undefined });
  const fetchStub = stubFetch();
  withFetch(t, fetchStub);
  const { status, body } = await callHandler(handler, {
    url: '/',
    method: 'POST',
    body: JSON.stringify({ image_url: 'https://93.184.216.34/x.jpg' }),
  });
  assert.equal(status, 503);
  assert.deepEqual(body, { error: 'vision_unavailable' });
  assert.equal(fetchStub.calls.length, 0);
});

test('upload with SauceNAO key only returns 503 (SauceNAO cannot take uploads)', async (t) => {
  const handler = captureHandler();
  withEnv(t, { GOOGLE_VISION_API_KEY: undefined, SAUCENAO_API_KEY: 'test-sauce-key' });
  const fetchStub = stubFetch();
  withFetch(t, fetchStub);
  const { status, body } = await callHandler(handler, {
    url: '/',
    method: 'POST',
    body: JSON.stringify({ image: TINY_PNG }),
  });
  assert.equal(status, 503);
  assert.deepEqual(body, { error: 'vision_unavailable' });
  assert.equal(fetchStub.calls.length, 0);
});

test('quota exhausted refuses BEFORE calling Google', async (t) => {
  const handler = captureHandler();
  withEnv(t, { GOOGLE_VISION_API_KEY: 'test-vision-key', SAUCENAO_API_KEY: undefined });
  const month = new Date().toISOString().slice(0, 7);
  await withUsage(t, { month, used: 1000 });
  const fetchStub = stubFetch();
  withFetch(t, fetchStub);
  const { status, body } = await callHandler(handler, {
    url: '/',
    method: 'POST',
    body: JSON.stringify({ image_url: 'https://93.184.216.34/x.jpg' }),
  });
  assert.equal(status, 503);
  assert.deepEqual(body, { error: 'vision_quota_exhausted' });
  assert.equal(fetchStub.calls.length, 0);
  const usage = await readVisionUsage();
  assert.equal(usage.used, 1000);
});

test('counter increments on a Vision call and resets on month rollover', async (t) => {
  withEnv(t, { GOOGLE_VISION_API_KEY: 'test-vision-key', SAUCENAO_API_KEY: undefined });
  const month = new Date().toISOString().slice(0, 7);
  // One backup/restore for the whole test: nested withUsage calls would
  // register FIFO restores and leave a mid-test counter behind.
  let backup = null;
  let hadFile = false;
  try {
    backup = await readFile(USAGE_FILE, 'utf8');
    hadFile = true;
  } catch {
    // No counter file yet.
  }
  t.after(async () => {
    if (hadFile) await writeFile(USAGE_FILE, backup);
    else await rm(USAGE_FILE, { force: true });
  });
  const setUsage = async (usage) => {
    await mkdir(path.dirname(USAGE_FILE), { recursive: true });
    await writeFile(USAGE_FILE, JSON.stringify(usage));
  };
  await setUsage({ month, used: 5 });
  const fetchStub = stubFetch();
  withFetch(t, fetchStub);
  const handler = captureHandler();
  const { status, body } = await callHandler(handler, {
    url: '/',
    method: 'POST',
    body: JSON.stringify({ image_url: 'https://93.184.216.34/x.jpg' }),
  });
  assert.equal(status, 202);
  const job = await pollJob(handler, body.job.id);
  assert.equal(job.status, 'done');
  assert.equal(job.sources.vision, 'done');
  assert.equal(job.sources.saucenao, 'unavailable');
  assert.equal((await readVisionUsage()).used, 6);
  await cleanupJob(job.id);

  // A Vision failure that reached Google still counts.
  await setUsage({ month, used: 41 });
  const failingFetch = stubFetch({ visionStatus: 500, vision: { error: { message: 'boom' } } });
  withFetch(t, failingFetch);
  const second = await callHandler(handler, {
    url: '/',
    method: 'POST',
    body: JSON.stringify({ image_url: 'https://93.184.216.34/x.jpg' }),
  });
  assert.equal(second.status, 202);
  const failedJob = await pollJob(handler, second.body.job.id);
  assert.equal(failedJob.status, 'error');
  assert.equal(failedJob.sources.vision, 'error');
  assert.equal((await readVisionUsage()).used, 42);
  await cleanupJob(failedJob.id);

  // A stale month reads as a fresh counter.
  await setUsage({ month: '2000-01', used: 999 });
  assert.deepEqual(await readVisionUsage(), { month, used: 0 });
  assert.deepEqual(await incrementVisionUsage(), { month, used: 1 });
});

test('URL job runs Vision + SauceNAO and maps both result sets', async (t) => {
  const handler = captureHandler();
  withEnv(t, { GOOGLE_VISION_API_KEY: 'test-vision-key', SAUCENAO_API_KEY: 'test-sauce-key' });
  await withUsage(t, null);
  const fetchStub = stubFetch();
  withFetch(t, fetchStub);
  const { status, body } = await callHandler(handler, {
    url: '/',
    method: 'POST',
    body: JSON.stringify({ image_url: 'https://93.184.216.34/photo.jpg' }),
  });
  assert.equal(status, 202);
  assert.equal(body.job.tool, 'reverse-image');
  assert.equal(body.job.inputType, 'url');
  assert.equal(body.job.imageUrl, 'https://93.184.216.34/photo.jpg');
  const job = await pollJob(handler, body.job.id);
  assert.equal(job.status, 'done');
  assert.equal(job.sources.vision, 'done');
  assert.equal(job.sources.saucenao, 'done');
  assert.deepEqual(job.labels, ['golden logo']);
  assert.equal(job.results.length, 6);
  assert.equal(job.results[0].engine, 'vision');
  assert.equal(job.results[4].engine, 'saucenao');
  assert.equal(job.results[4].similarity, 92.5);
  assert.equal(job.usage.limit, 1000);
  // Vision got the URL form, SauceNAO got the URL + its key param.
  const visionCall = fetchStub.calls.find((c) => String(c.url).includes('vision.googleapis.com'));
  const visionBody = JSON.parse(visionCall.options.body);
  assert.equal(visionBody.requests[0].image.source.imageUri, 'https://93.184.216.34/photo.jpg');
  assert.equal(visionBody.requests[0].features[0].type, 'WEB_DETECTION');
  const sauceCall = fetchStub.calls.find((c) => String(c.url).includes('saucenao.com'));
  assert.match(String(sauceCall.url), /output_type=2/);
  assert.match(String(sauceCall.url), /url=https%3A%2F%2F93\.184\.216\.34%2Fphoto\.jpg/);
  await cleanupJob(job.id);
});

test('SauceNAO-only mode: URL input runs without a Vision key', async (t) => {
  const handler = captureHandler();
  withEnv(t, { GOOGLE_VISION_API_KEY: undefined, SAUCENAO_API_KEY: 'test-sauce-key' });
  const fetchStub = stubFetch();
  withFetch(t, fetchStub);
  const { status, body } = await callHandler(handler, {
    url: '/',
    method: 'POST',
    body: JSON.stringify({ image_url: 'https://93.184.216.34/art.jpg' }),
  });
  assert.equal(status, 202);
  const job = await pollJob(handler, body.job.id);
  assert.equal(job.status, 'done');
  assert.equal(job.sources.vision, 'unavailable');
  assert.equal(job.sources.saucenao, 'done');
  assert.equal(job.results.length, 2);
  assert.equal(fetchStub.calls.filter((c) => String(c.url).includes('vision.googleapis.com')).length, 0);
  await cleanupJob(job.id);
});

test('upload job sends base64 to Vision, skips SauceNAO, and deletes the temp file', async (t) => {
  const handler = captureHandler();
  withEnv(t, { GOOGLE_VISION_API_KEY: 'test-vision-key', SAUCENAO_API_KEY: 'test-sauce-key' });
  await withUsage(t, null);
  const fetchStub = stubFetch();
  withFetch(t, fetchStub);
  const before = new Set(await readdir(TMP_DIR).catch(() => []));
  const { status, body } = await callHandler(handler, {
    url: '/',
    method: 'POST',
    body: JSON.stringify({ image: TINY_PNG }),
  });
  assert.equal(status, 202);
  assert.equal(body.job.inputType, 'upload');
  assert.equal(body.job.imageUrl, null);
  const job = await pollJob(handler, body.job.id);
  assert.equal(job.status, 'done');
  assert.equal(job.sources.vision, 'done');
  assert.equal(job.sources.saucenao, 'skipped_uploads');
  assert.equal(job.results.length, 4);
  const visionCall = fetchStub.calls.find((c) => String(c.url).includes('vision.googleapis.com'));
  const visionBody = JSON.parse(visionCall.options.body);
  assert.equal(typeof visionBody.requests[0].image.content, 'string');
  assert.equal(fetchStub.calls.filter((c) => String(c.url).includes('saucenao.com')).length, 0);
  const after = new Set(await readdir(TMP_DIR).catch(() => []));
  assert.deepEqual([...after].filter((name) => !before.has(name)), []);
  await cleanupJob(job.id);
});

test('busy: a second POST while a job runs returns 409 with the running job id', async (t) => {
  const handler = captureHandler();
  withEnv(t, { GOOGLE_VISION_API_KEY: 'test-vision-key', SAUCENAO_API_KEY: undefined });
  await withUsage(t, null);
  let releaseVision;
  const hanging = new Promise((resolve) => {
    releaseVision = resolve;
  });
  const calls = [];
  const stub = async (url) => {
    calls.push(String(url));
    if (String(url).includes('vision.googleapis.com')) return hanging;
    throw new Error(`unexpected fetch: ${url}`);
  };
  withFetch(t, stub);
  const first = await callHandler(handler, {
    url: '/',
    method: 'POST',
    body: JSON.stringify({ image_url: 'https://93.184.216.34/a.jpg' }),
  });
  assert.equal(first.status, 202);
  const second = await callHandler(handler, {
    url: '/',
    method: 'POST',
    body: JSON.stringify({ image_url: 'https://93.184.216.34/b.jpg' }),
  });
  assert.equal(second.status, 409);
  assert.deepEqual(second.body, { error: 'reverse_image_busy', jobId: first.body.job.id });
  releaseVision({
    ok: true,
    status: 200,
    json: async () => VISION_OK,
  });
  const job = await pollJob(handler, first.body.job.id);
  assert.equal(job.status, 'done');
  await cleanupJob(job.id);
});

test('GET list returns only this tool jobs; unknown id 404s; stale running reads interrupted', async (t) => {
  const handler = captureHandler();
  const month = new Date().toISOString().slice(0, 7);
  const ownId = 'zzzz-reverse-image-list-1';
  const otherId = 'zzzz-sherlock-list-1';
  await mkdir(path.join(JOBS_DIR, ownId), { recursive: true });
  await writeFile(
    path.join(JOBS_DIR, ownId, 'job.json'),
    JSON.stringify({
      id: ownId, tool: 'reverse-image', status: 'done',
      startedAt: `${month}-01T00:00:00.000Z`, results: [],
    }),
  );
  await mkdir(path.join(JOBS_DIR, otherId), { recursive: true });
  await writeFile(
    path.join(JOBS_DIR, otherId, 'job.json'),
    JSON.stringify({
      id: otherId, tool: 'sherlock', status: 'done',
      startedAt: `${month}-01T00:00:01.000Z`, results: [],
    }),
  );
  t.after(async () => {
    await cleanupJob(ownId);
    await cleanupJob(otherId);
  });
  const { status, body } = await callHandler(handler, { url: '/', method: 'GET' });
  assert.equal(status, 200);
  assert.ok(body.jobs.some((job) => job.id === ownId));
  assert.ok(!body.jobs.some((job) => job.id === otherId));
  assert.ok(body.jobs.every((job) => job.tool === 'reverse-image'));
  const missing = await callHandler(handler, { url: '/nope', method: 'GET' });
  assert.deepEqual(missing, { status: 404, body: { error: 'job_not_found' } });

  const staleId = 'zzzz-reverse-image-stale-1';
  await mkdir(path.join(JOBS_DIR, staleId), { recursive: true });
  await writeFile(
    path.join(JOBS_DIR, staleId, 'job.json'),
    JSON.stringify({
      id: staleId, tool: 'reverse-image', status: 'running',
      startedAt: `${month}-01T00:00:00.000Z`, results: [],
    }),
  );
  t.after(() => cleanupJob(staleId));
  const stale = await callHandler(handler, { url: `/${staleId}`, method: 'GET' });
  assert.equal(stale.body.job.status, 'interrupted');
});

test('GET status reports key presence and usage without calling an upstream', async (t) => {
  const handler = captureHandler();
  withEnv(t, { GOOGLE_VISION_API_KEY: undefined, SAUCENAO_API_KEY: 'test-sauce-key' });
  const month = new Date().toISOString().slice(0, 7);
  await withUsage(t, { month, used: 312 });
  const fetchStub = stubFetch();
  withFetch(t, fetchStub);
  const { status, body } = await callHandler(handler, { url: '/status', method: 'GET' });
  assert.equal(status, 200);
  assert.equal(body.visionAvailable, false);
  assert.equal(body.saucenaoAvailable, true);
  assert.deepEqual(body.usage, { month, used: 312, limit: 1000 });
  assert.equal(fetchStub.calls.length, 0);
  const other = await callHandler(handler, { url: '/', method: 'DELETE' });
  assert.deepEqual(other, { status: 404, body: { error: 'not_found' } });
});
