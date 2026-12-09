import test from 'node:test';
import assert from 'node:assert/strict';
import { osintHunterProxy } from './osint-hunter.js';

// Mocked Hunter responses only — these tests NEVER call api.hunter.io
// and spend 0 credits. The real key is never read here: tests set
// HUNTER_API_KEY to a dummy value, and the stub fetch answers instead
// of the network.

const DOMAIN_BODY = {
  data: {
    domain: 'example.com',
    emails: [
      {
        value: 'alex@example.com',
        first_name: 'Alex',
        last_name: 'Sample',
        position: 'Chief Technology Officer',
        confidence: 94,
        sources: [{ domain: 'blog.example.org', uri: 'https://blog.example.org/team' }],
      },
    ],
  },
  meta: { results: 1 },
};

const FINDER_BODY = {
  data: {
    first_name: 'Alex',
    last_name: 'Sample',
    domain: 'example.com',
    position: 'Chief Technology Officer',
    company: 'Example Inc',
    email: 'alex@example.com',
    score: 94,
    sources: [{ domain: 'example.com', uri: 'https://example.com/about' }],
  },
};

const VERIFIER_BODY = {
  data: {
    email: 'alex@example.com',
    status: 'valid',
    score: 95,
    regexp: true,
    gibberish: false,
    disposable: false,
    webmail: false,
    mx_records: true,
    smtp_server: true,
    smtp_check: true,
    accept_all: false,
    block: false,
    sources: [],
  },
};

const ACCOUNT_BODY = {
  data: {
    requests: { searches: { used: 3, available: 50 } },
  },
};

function captureHandler() {
  let handler;
  osintHunterProxy().configureServer({
    middlewares: {
      use(_route, fn) {
        handler = fn;
      },
    },
  });
  return handler;
}

function mockReq(body, method = 'POST') {
  const data = Buffer.from(JSON.stringify(body), 'utf8');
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

async function callHandler(handler, body) {
  const res = mockRes();
  await handler(mockReq(body), res);
  return { status: res.status, body: res.body ? JSON.parse(res.body) : null };
}

function stubFetch(routes) {
  return async (url) => {
    for (const [match, answer] of routes) {
      if (url.includes(match)) {
        const status = answer.status ?? 200;
        return {
          ok: status >= 200 && status < 300,
          status,
          headers: { get: (name) => (name === 'x-credits-used' ? '1' : null) },
          text: async () => JSON.stringify(answer.body ?? {}),
        };
      }
    }
    throw new Error(`unexpected fetch: ${url}`);
  };
}

test('domain search passes the email list through unchanged', async () => {
  const previousFetch = globalThis.fetch;
  const previousKey = process.env.HUNTER_API_KEY;
  process.env.HUNTER_API_KEY = 'test-key';
  globalThis.fetch = stubFetch([
    ['domain-search', { body: DOMAIN_BODY }],
    ['/account', { body: ACCOUNT_BODY }],
  ]);
  try {
    const { status, body } = await callHandler(captureHandler(), {
      action: 'domain',
      domain: 'example.com',
    });
    assert.equal(status, 200);
    assert.equal(body.action, 'domain');
    assert.equal(body.total, 1);
    assert.equal(body.emails[0].value, 'alex@example.com');
    assert.equal(body.emails[0].confidence, 94);
    assert.equal(body.emails[0].sources[0].uri, 'https://blog.example.org/team');
    assert.equal(body.creditsUsed, 1);
    assert.equal(body.creditsRemaining, 47);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.HUNTER_API_KEY;
    else process.env.HUNTER_API_KEY = previousKey;
  }
});

test('domain search rejects a bad domain without calling Hunter', async () => {
  let called = false;
  const previousFetch = globalThis.fetch;
  const previousKey = process.env.HUNTER_API_KEY;
  process.env.HUNTER_API_KEY = 'test-key';
  globalThis.fetch = async () => {
    called = true;
    throw new Error('must not fetch');
  };
  try {
    const { status, body } = await callHandler(captureHandler(), {
      action: 'domain',
      domain: 'not a domain',
    });
    assert.equal(status, 400);
    assert.equal(body.error, 'invalid_domain');
    assert.equal(called, false);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.HUNTER_API_KEY;
    else process.env.HUNTER_API_KEY = previousKey;
  }
});

test('email finder returns the likely address and score', async () => {
  const previousFetch = globalThis.fetch;
  const previousKey = process.env.HUNTER_API_KEY;
  process.env.HUNTER_API_KEY = 'test-key';
  globalThis.fetch = stubFetch([
    ['email-finder', { body: FINDER_BODY }],
    ['/account', { body: ACCOUNT_BODY }],
  ]);
  try {
    const { status, body } = await callHandler(captureHandler(), {
      action: 'finder',
      firstName: 'Alex',
      lastName: 'Sample',
      domain: 'example.com',
    });
    assert.equal(status, 200);
    assert.equal(body.action, 'finder');
    assert.equal(body.found, true);
    assert.equal(body.email, 'alex@example.com');
    assert.equal(body.score, 94);
    assert.equal(body.position, 'Chief Technology Officer');
    assert.equal(body.company, 'Example Inc');
    assert.equal(body.creditsRemaining, 47);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.HUNTER_API_KEY;
    else process.env.HUNTER_API_KEY = previousKey;
  }
});

test('email finder 404 becomes found:false, not an error', async () => {
  const previousFetch = globalThis.fetch;
  const previousKey = process.env.HUNTER_API_KEY;
  process.env.HUNTER_API_KEY = 'test-key';
  globalThis.fetch = stubFetch([
    ['email-finder', { status: 404, body: { errors: [{ id: 404 }] } }],
    ['/account', { body: ACCOUNT_BODY }],
  ]);
  try {
    const { status, body } = await callHandler(captureHandler(), {
      action: 'finder',
      firstName: 'Nobody',
      lastName: 'Here',
      domain: 'example.com',
    });
    assert.equal(status, 200);
    assert.equal(body.found, false);
    assert.equal(body.email, null);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.HUNTER_API_KEY;
    else process.env.HUNTER_API_KEY = previousKey;
  }
});

test('email finder rejects a bad name without calling Hunter', async () => {
  let called = false;
  const previousFetch = globalThis.fetch;
  const previousKey = process.env.HUNTER_API_KEY;
  process.env.HUNTER_API_KEY = 'test-key';
  globalThis.fetch = async () => {
    called = true;
    throw new Error('must not fetch');
  };
  try {
    const { status, body } = await callHandler(captureHandler(), {
      action: 'finder',
      firstName: 'Alex123',
      lastName: 'Sample',
      domain: 'example.com',
    });
    assert.equal(status, 400);
    assert.equal(body.error, 'invalid_name');
    assert.equal(called, false);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.HUNTER_API_KEY;
    else process.env.HUNTER_API_KEY = previousKey;
  }
});

test('email verifier returns status, score and the check flags', async () => {
  const previousFetch = globalThis.fetch;
  const previousKey = process.env.HUNTER_API_KEY;
  process.env.HUNTER_API_KEY = 'test-key';
  globalThis.fetch = stubFetch([
    ['email-verifier', { body: VERIFIER_BODY }],
    ['/account', { body: ACCOUNT_BODY }],
  ]);
  try {
    const { status, body } = await callHandler(captureHandler(), {
      action: 'verifier',
      email: 'alex@example.com',
    });
    assert.equal(status, 200);
    assert.equal(body.action, 'verifier');
    assert.equal(body.status, 'valid');
    assert.equal(body.score, 95);
    assert.equal(body.checks.mxRecords, true);
    assert.equal(body.checks.smtpCheck, true);
    assert.equal(body.checks.disposable, false);
    assert.equal(body.creditsRemaining, 47);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.HUNTER_API_KEY;
    else process.env.HUNTER_API_KEY = previousKey;
  }
});

test('email verifier rejects a bad email without calling Hunter', async () => {
  let called = false;
  const previousFetch = globalThis.fetch;
  const previousKey = process.env.HUNTER_API_KEY;
  process.env.HUNTER_API_KEY = 'test-key';
  globalThis.fetch = async () => {
    called = true;
    throw new Error('must not fetch');
  };
  try {
    const { status, body } = await callHandler(captureHandler(), {
      action: 'verifier',
      email: 'not-an-email',
    });
    assert.equal(status, 400);
    assert.equal(body.error, 'invalid_email');
    assert.equal(called, false);
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.HUNTER_API_KEY;
    else process.env.HUNTER_API_KEY = previousKey;
  }
});

test('unknown action is rejected', async () => {
  const previousFetch = globalThis.fetch;
  const previousKey = process.env.HUNTER_API_KEY;
  process.env.HUNTER_API_KEY = 'test-key';
  globalThis.fetch = async () => {
    throw new Error('must not fetch');
  };
  try {
    const { status, body } = await callHandler(captureHandler(), {
      action: 'enrich',
      domain: 'example.com',
    });
    assert.equal(status, 400);
    assert.equal(body.error, 'invalid_action');
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.HUNTER_API_KEY;
    else process.env.HUNTER_API_KEY = previousKey;
  }
});

test('email verifier retries once after a 202 and then succeeds', async () => {
  const previousFetch = globalThis.fetch;
  const previousKey = process.env.HUNTER_API_KEY;
  process.env.HUNTER_API_KEY = 'test-key';
  let calls = 0;
  globalThis.fetch = async (url) => {
    if (url.includes('/account')) {
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: async () => JSON.stringify(ACCOUNT_BODY),
      };
    }
    calls += 1;
    if (calls === 1) {
      return {
        ok: false,
        status: 202,
        headers: { get: () => null },
        text: async () => JSON.stringify({}),
      };
    }
    return {
      ok: true,
      status: 200,
      headers: { get: (name) => (name === 'x-credits-used' ? '1' : null) },
      text: async () => JSON.stringify(VERIFIER_BODY),
    };
  };
  try {
    const { status, body } = await callHandler(captureHandler(), {
      action: 'verifier',
      email: 'alex@example.com',
    });
    assert.equal(calls, 2);
    assert.equal(status, 200);
    assert.equal(body.status, 'valid');
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.HUNTER_API_KEY;
    else process.env.HUNTER_API_KEY = previousKey;
  }
});

test('missing API key is 503 hunter_unavailable', async () => {
  const previousFetch = globalThis.fetch;
  const previousKey = process.env.HUNTER_API_KEY;
  delete process.env.HUNTER_API_KEY;
  globalThis.fetch = async () => {
    throw new Error('must not fetch');
  };
  try {
    const { status, body } = await callHandler(captureHandler(), {
      action: 'domain',
      domain: 'example.com',
    });
    assert.equal(status, 503);
    assert.equal(body.error, 'hunter_unavailable');
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.HUNTER_API_KEY;
    else process.env.HUNTER_API_KEY = previousKey;
  }
});

test('Hunter 429 becomes 429 hunter_rate_limited', async () => {
  const previousFetch = globalThis.fetch;
  const previousKey = process.env.HUNTER_API_KEY;
  process.env.HUNTER_API_KEY = 'test-key';
  globalThis.fetch = stubFetch([
    ['domain-search', { status: 429, body: {} }],
  ]);
  try {
    const { status, body } = await callHandler(captureHandler(), {
      action: 'domain',
      domain: 'example.com',
    });
    assert.equal(status, 429);
    assert.equal(body.error, 'hunter_rate_limited');
  } finally {
    globalThis.fetch = previousFetch;
    if (previousKey === undefined) delete process.env.HUNTER_API_KEY;
    else process.env.HUNTER_API_KEY = previousKey;
  }
});
