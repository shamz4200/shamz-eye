import test from 'node:test';
import assert from 'node:assert/strict';
import { createOsintExiftoolSource } from './source.js';

function stubFetch(handler) {
  return async (url, options) => handler(url, options);
}

const PHOTO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const PDF = 'data:application/pdf;base64,JVBERi0xLjQK';
const RESULTS = [
  { metadata: { fileName: 'a.png', pin: null }, error: null },
  { metadata: null, error: 'unsupported_file_type' },
];

test('analysePhoto posts the legacy image shape and returns metadata', async () => {
  const source = createOsintExiftoolSource({
    fetchImpl: stubFetch(async (url, options) => {
      assert.equal(url, '/api/osint/exiftool');
      assert.equal(options.method, 'POST');
      assert.deepEqual(JSON.parse(options.body), { image: PHOTO });
      return {
        ok: true,
        json: async () => ({ metadata: { fileName: 'a.png', pin: null }, error: null }),
      };
    }),
  });
  const result = await source.analysePhoto(PHOTO);
  assert.equal(result.fileName, 'a.png');
});

test('analysePhoto rejects a non-image data URL without fetching', async () => {
  let called = false;
  const source = createOsintExiftoolSource({
    fetchImpl: stubFetch(async () => {
      called = true;
      throw new Error('must not fetch');
    }),
  });
  await assert.rejects(source.analysePhoto(PDF), /must be an image data URL/);
  assert.equal(called, false);
});

test('analysePhoto throws when the provider errors', async () => {
  const source = createOsintExiftoolSource({
    fetchImpl: stubFetch(async () => ({
      ok: false,
      json: async () => ({ error: 'exiftool_unavailable' }),
    })),
  });
  await assert.rejects(source.analysePhoto(PHOTO), /exiftool HTTP 503|exiftool HTTP/);
});

test('analysePhoto throws when the provider reports an error with no metadata', async () => {
  const source = createOsintExiftoolSource({
    fetchImpl: stubFetch(async () => ({
      ok: true,
      json: async () => ({ metadata: null, error: 'exiftool_unavailable' }),
    })),
  });
  await assert.rejects(source.analysePhoto(PHOTO), /metadata unavailable/);
});

test('analyseFiles posts the batch shape and returns per-file results', async () => {
  const source = createOsintExiftoolSource({
    fetchImpl: stubFetch(async (url, options) => {
      assert.equal(url, '/api/osint/exiftool');
      assert.deepEqual(JSON.parse(options.body), { files: [PHOTO, PDF] });
      return {
        ok: true,
        json: async () => ({ results: RESULTS, error: null }),
      };
    }),
  });
  const results = await source.analyseFiles([PHOTO, PDF]);
  assert.equal(results.length, 2);
  assert.equal(results[0].metadata.fileName, 'a.png');
  assert.equal(results[1].error, 'unsupported_file_type');
});

test('analyseFiles rejects an empty list, 11 files, or a non-data URL', async () => {
  const source = createOsintExiftoolSource({
    fetchImpl: stubFetch(async () => {
      throw new Error('must not fetch');
    }),
  });
  await assert.rejects(source.analyseFiles([]), /1-10 data URLs/);
  await assert.rejects(
    source.analyseFiles(Array.from({ length: 11 }, () => PHOTO)),
    /1-10 data URLs/,
  );
  await assert.rejects(source.analyseFiles([PHOTO, 'not-a-data-url']), /1-10 data URLs/);
  await assert.rejects(source.analyseFiles('not-an-array'), /1-10 data URLs/);
});

test('analyseFiles throws on an HTTP error or a malformed reply', async () => {
  const httpError = createOsintExiftoolSource({
    fetchImpl: stubFetch(async () => ({
      ok: false,
      json: async () => ({ error: 'image_too_large' }),
    })),
  });
  await assert.rejects(httpError.analyseFiles([PHOTO]), /exiftool HTTP/);
  const malformed = createOsintExiftoolSource({
    fetchImpl: stubFetch(async () => ({
      ok: true,
      json: async () => ({ error: null }),
    })),
  });
  await assert.rejects(malformed.analyseFiles([PHOTO]), /Malformed/);
});

test('analyseFiles honours an abort signal', async () => {
  const source = createOsintExiftoolSource({
    fetchImpl: stubFetch(async () => ({
      ok: true,
      json: async () => ({ results: RESULTS, error: null }),
    })),
  });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    source.analyseFiles([PHOTO], { signal: controller.signal }),
    (error) => error.name === 'AbortError',
  );
});
