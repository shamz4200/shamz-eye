import test from 'node:test';
import assert from 'node:assert/strict';
import { osintHoleheProxy, parseHoleheOutput } from './osint-holehe.js';

// The retry path runs the real holehe-retry.py against real sites
// (Holehe costs nothing — it only probes forgot-password flows), so the
// retry test asserts shape and "requested sites only", never a specific
// verdict: a site may answer used, not used, or rate-limited on any run.

function captureHandler() {
  let handler;
  osintHoleheProxy().configureServer({
    middlewares: {
      use(_route, fn) {
        handler = fn;
      },
    },
  });
  return handler;
}

function mockReq(body, method = 'POST') {
  const data = Buffer.from(
    typeof body === 'string' ? body : JSON.stringify(body),
    'utf8',
  );
  return {
    method,
    async *[Symbol.asyncIterator]() {
      yield data;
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

async function callHandler(handler, body, method) {
  const res = mockRes();
  await handler(mockReq(body, method), res);
  return { status: res.status, body: res.body ? JSON.parse(res.body) : null };
}

test('parseHoleheOutput sorts lines into used, not-used and rate-limited', () => {
  const parsed = parseHoleheOutput(
    [
      '[+] github.com',
      '[-] google.com',
      '[x] instagram.com',
      '[+] Email used, [-] Email not used, [x] Rate limit',
      '3 websites checked in 1.23 seconds',
    ].join('\n'),
  );
  assert.deepEqual(parsed.used, ['github.com']);
  assert.deepEqual(parsed.notUsed, ['google.com']);
  assert.deepEqual(parsed.rateLimited, ['instagram.com']);
  assert.equal(parsed.checked, 3);
});

test('parseHoleheOutput dedupes a site listed twice (diigo)', () => {
  const parsed = parseHoleheOutput(
    '[+] diigo.com\n[+] diigo.com\n[-] diigo.com\n2 websites checked in 0.5 seconds\n',
  );
  assert.deepEqual(parsed.used, ['diigo.com']);
  assert.deepEqual(parsed.notUsed, ['diigo.com']);
});

test('parseHoleheOutput ignores the legend and counts zero without a summary', () => {
  const parsed = parseHoleheOutput('[+] Email used, [-] Email not used, [x] Rate limit\n');
  assert.deepEqual(parsed.used, []);
  assert.equal(parsed.checked, 0);
});

test('handler rejects a bad email without spawning Holehe', async () => {
  const { status, body } = await callHandler(captureHandler(), {
    email: 'not-an-email',
  });
  assert.equal(status, 400);
  assert.equal(body.error, 'invalid_email');
});

test('handler rejects bad retry site lists', async () => {
  const base = { email: 'testuser000xyz@example.com' };
  const notArray = await callHandler(captureHandler(), {
    ...base,
    retrySites: 'google.com',
  });
  assert.equal(notArray.status, 400);
  assert.equal(notArray.body.error, 'invalid_retry_sites');
  const empty = await callHandler(captureHandler(), { ...base, retrySites: [] });
  assert.equal(empty.status, 400);
  assert.equal(empty.body.error, 'invalid_retry_sites');
  const badToken = await callHandler(captureHandler(), {
    ...base,
    retrySites: ['google.com', 'not a site'],
  });
  assert.equal(badToken.status, 400);
  assert.equal(badToken.body.error, 'invalid_retry_sites');
  const tooMany = await callHandler(captureHandler(), {
    ...base,
    retrySites: Array.from({ length: 122 }, (_, i) => `site${i}.com`),
  });
  assert.equal(tooMany.status, 400);
  assert.equal(tooMany.body.error, 'invalid_retry_sites');
});

test('retry runs only the requested sites and returns the same shape', async () => {
  const { status, body } = await callHandler(captureHandler(), {
    email: 'testuser000xyz@example.com',
    retrySites: ['google.com', 'gravatar.com'],
  });
  assert.equal(status, 200);
  assert.equal(body.email, 'testuser000xyz@example.com');
  assert.equal(body.checked, 2);
  assert.equal(typeof body.durationMs, 'number');
  const all = [...body.used, ...body.notUsed, ...body.rateLimited];
  assert.equal(all.length, 2);
  // Gravatar reports itself as en.gravatar.com; google as google.com.
  for (const site of all) {
    assert.ok(
      site === 'google.com' || site.endsWith('gravatar.com'),
      `unexpected site in retry output: ${site}`,
    );
  }
});

test('non-POST is 405 and invalid JSON is 400', async () => {
  const get = await callHandler(captureHandler(), {}, 'GET');
  assert.equal(get.status, 405);
  assert.equal(get.body.error, 'method_not_allowed');
  const bad = await callHandler(captureHandler(), '{not json');
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error, 'invalid_json');
});
