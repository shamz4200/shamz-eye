import test from 'node:test';
import assert from 'node:assert/strict';
import { createOsintHunterSource } from './source.js';

function stubFetch(handler) {
  return async (url, options) => handler(url, options);
}

test('searchDomain returns the provider payload unchanged', async () => {
  const source = createOsintHunterSource({
    fetchImpl: stubFetch(async (url, options) => {
      assert.equal(url, '/api/osint/hunter');
      assert.equal(options.method, 'POST');
      assert.deepEqual(JSON.parse(options.body), {
        action: 'domain',
        domain: 'example.com',
      });
      return {
        ok: true,
        json: async () => ({
          action: 'domain',
          domain: 'example.com',
          total: 1,
          emails: [{ value: 'alex@example.com' }],
        }),
      };
    }),
  });
  const result = await source.searchDomain('example.com');
  assert.equal(result.emails[0].value, 'alex@example.com');
});

test('searchDomain throws when the provider errors', async () => {
  const source = createOsintHunterSource({
    fetchImpl: stubFetch(async () => ({
      ok: false,
      json: async () => ({ error: 'hunter_unavailable' }),
    })),
  });
  await assert.rejects(source.searchDomain('example.com'), /Hunter search unavailable/);
});

test('findPerson posts the finder action with the name and domain', async () => {
  const source = createOsintHunterSource({
    fetchImpl: stubFetch(async (url, options) => {
      assert.deepEqual(JSON.parse(options.body), {
        action: 'finder',
        firstName: 'Alex',
        lastName: 'Sample',
        domain: 'example.com',
      });
      return {
        ok: true,
        json: async () => ({
          action: 'finder',
          found: true,
          email: 'alex@example.com',
          score: 94,
        }),
      };
    }),
  });
  const result = await source.findPerson('Alex', 'Sample', 'example.com');
  assert.equal(result.email, 'alex@example.com');
  assert.equal(result.score, 94);
});

test('findPerson throws when the action is wrong', async () => {
  const source = createOsintHunterSource({
    fetchImpl: stubFetch(async () => ({
      ok: true,
      json: async () => ({ action: 'domain', emails: [] }),
    })),
  });
  await assert.rejects(
    source.findPerson('Alex', 'Sample', 'example.com'),
    /Hunter email finder unavailable/,
  );
});

test('verifyEmail posts the verifier action and returns the verdict', async () => {
  const source = createOsintHunterSource({
    fetchImpl: stubFetch(async (url, options) => {
      assert.deepEqual(JSON.parse(options.body), {
        action: 'verifier',
        email: 'alex@example.com',
      });
      return {
        ok: true,
        json: async () => ({
          action: 'verifier',
          email: 'alex@example.com',
          status: 'valid',
          score: 95,
          checks: { mxRecords: true },
        }),
      };
    }),
  });
  const result = await source.verifyEmail('alex@example.com');
  assert.equal(result.status, 'valid');
  assert.equal(result.checks.mxRecords, true);
});

test('verifyEmail throws when the provider errors', async () => {
  const source = createOsintHunterSource({
    fetchImpl: stubFetch(async () => ({
      ok: false,
      json: async () => ({ error: 'hunter_unavailable' }),
    })),
  });
  await assert.rejects(
    source.verifyEmail('alex@example.com'),
    /Hunter email verification unavailable/,
  );
});
