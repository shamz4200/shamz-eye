import test from 'node:test';
import assert from 'node:assert/strict';
import { createOsintHoleheSource } from './source.js';

function stubFetch(handler) {
  return async (url, options) => handler(url, options);
}

const EMAIL = 'testuser000xyz@example.com';
const CHECK = {
  email: EMAIL,
  checked: 121,
  used: ['github.com'],
  notUsed: ['google.com'],
  rateLimited: ['instagram.com', 'gravatar.com'],
  durationMs: 17000,
};

test('checkEmail posts the email and returns the provider payload', async () => {
  const source = createOsintHoleheSource({
    fetchImpl: stubFetch(async (url, options) => {
      assert.equal(url, '/api/osint/holehe');
      assert.equal(options.method, 'POST');
      assert.deepEqual(JSON.parse(options.body), { email: EMAIL });
      return { ok: true, json: async () => CHECK };
    }),
  });
  const result = await source.checkEmail(EMAIL);
  assert.equal(result.checked, 121);
  assert.deepEqual(result.rateLimited, ['instagram.com', 'gravatar.com']);
});

test('checkEmail throws when the provider errors', async () => {
  const source = createOsintHoleheSource({
    fetchImpl: stubFetch(async () => ({
      ok: false,
      json: async () => ({ error: 'holehe_unavailable' }),
    })),
  });
  await assert.rejects(source.checkEmail(EMAIL), /email check unavailable/);
});

test('retryRateLimited posts only the rate-limited sites', async () => {
  const retry = {
    email: EMAIL,
    checked: 2,
    used: [],
    notUsed: ['gravatar.com'],
    rateLimited: ['instagram.com'],
    durationMs: 2100,
  };
  const source = createOsintHoleheSource({
    fetchImpl: stubFetch(async (url, options) => {
      assert.equal(url, '/api/osint/holehe');
      assert.deepEqual(JSON.parse(options.body), {
        email: EMAIL,
        retrySites: ['instagram.com', 'gravatar.com'],
      });
      return { ok: true, json: async () => retry };
    }),
  });
  const result = await source.retryRateLimited(EMAIL, [
    'instagram.com',
    'gravatar.com',
  ]);
  assert.equal(result.checked, 2);
  assert.deepEqual(result.notUsed, ['gravatar.com']);
  assert.deepEqual(result.rateLimited, ['instagram.com']);
});

test('retryRateLimited rejects an empty or bad site list without fetching', async () => {
  let called = false;
  const source = createOsintHoleheSource({
    fetchImpl: stubFetch(async () => {
      called = true;
      throw new Error('must not fetch');
    }),
  });
  await assert.rejects(source.retryRateLimited(EMAIL, []), /at least one site/);
  await assert.rejects(
    source.retryRateLimited(EMAIL, ['instagram.com', 42]),
    /at least one site/,
  );
  assert.equal(called, false);
});

test('retryRateLimited throws when the provider errors', async () => {
  const source = createOsintHoleheSource({
    fetchImpl: stubFetch(async () => ({
      ok: false,
      json: async () => ({ error: 'holehe_failed' }),
    })),
  });
  await assert.rejects(
    source.retryRateLimited(EMAIL, ['instagram.com']),
    /email retry unavailable/,
  );
});
