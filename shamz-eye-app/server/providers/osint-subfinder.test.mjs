import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  osintSubfinderProxy,
  parseSubfinderJsonl,
} from './osint-subfinder.js';

// Real Subfinder -json (JSONL) lines, captured 2026-12-06 from a live
// `subfinder -d iana.org -duc -json` run (see
// ~/workspace/shamz-eye/subfinder-build/smoke/full-iana.json — 44 unique
// hosts). The parser test feeds these verbatim, plus edge cases, so the
// parse path is proven even when this VM's egress returns 0 results.
const CAPTURED_LINES = [
  '{"host":"rzm-gtld-ote.iana.org","input":"iana.org","source":"anubis"}',
  '{"host":"lists.iana.org","input":"iana.org","source":"hackertarget"}',
  '{"host":"handbook.int.iana.org","input":"iana.org","source":"anubis"}',
  '{"host":"ftp.iana.org","input":"iana.org","source":"crtsh"}',
  '{"host":"www.rzm.iana.org","input":"iana.org","source":"crtsh"}',
  '{"host":"rzm-epp.iana.org","input":"iana.org","source":"crtsh"}',
];

const JOBS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/jobs',
);

function captureHandler() {
  let handler;
  osintSubfinderProxy().configureServer({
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

function childAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test('Subfinder JSONL parsing: real captured output, deduped and sorted', () => {
  const names = parseSubfinderJsonl(CAPTURED_LINES.join('\n'), 'iana.org');
  assert.deepEqual(names, [
    'ftp.iana.org',
    'handbook.int.iana.org',
    'lists.iana.org',
    'rzm-epp.iana.org',
    'rzm-gtld-ote.iana.org',
    'www.rzm.iana.org',
  ]);
});

test('Subfinder JSONL parsing: duplicates, bad lines, out-of-domain hosts, case', () => {
  const text = [
    ...CAPTURED_LINES,
    CAPTURED_LINES[0], // exact duplicate
    '{"host":"FTP.iana.org","input":"iana.org","source":"crtsh"}', // case duplicate
    '{"host":"www.example.com","input":"example.com","source":"crtsh"}', // other domain
    '{"host":"iana.org","input":"iana.org","source":"crtsh"}', // the bare domain itself
    'not json at all',
    '{"host":123,"input":"iana.org"}',
    '',
  ].join('\n');
  const names = parseSubfinderJsonl(text, 'iana.org');
  assert.deepEqual(names, [
    'ftp.iana.org',
    'handbook.int.iana.org',
    'iana.org',
    'lists.iana.org',
    'rzm-epp.iana.org',
    'rzm-gtld-ote.iana.org',
    'www.rzm.iana.org',
  ]);
});

test('Subfinder JSONL parsing: empty output is an empty result, not an error', () => {
  assert.deepEqual(parseSubfinderJsonl('', 'example.com'), []);
  assert.deepEqual(parseSubfinderJsonl('\n\n', 'example.com'), []);
});

test('Subfinder provider rejects invalid domains and malformed bodies', async (t) => {
  const handler = captureHandler();
  const badDomain = await callHandler(handler, {
    url: '/',
    method: 'POST',
    body: JSON.stringify({ domain: 'not a domain' }),
  });
  assert.equal(badDomain.status, 400);
  assert.equal(badDomain.body.error, 'invalid_domain');

  const missingDomain = await callHandler(handler, {
    url: '/',
 method: 'POST',
    body: JSON.stringify({}),
  });
  assert.equal(missingDomain.status, 400);
  assert.equal(missingDomain.body.error, 'invalid_domain');

  const ssrf = await callHandler(handler, {
    url: '/',
 method: 'POST',
    body: JSON.stringify({ domain: 'https://example.com/evil' }),
  });
  assert.equal(ssrf.status, 400);
  assert.equal(ssrf.body.error, 'invalid_domain');

  const badJson = await callHandler(handler, {
    url: '/', method: 'POST',
    body: '{not json',
  });
  assert.equal(badJson.status, 400);
  assert.equal(badJson.body.error, 'invalid_json');

  const unknownJob = await callHandler(handler, {
    url: '/no-such-job-id',
    method: 'GET',
  });
  assert.equal(unknownJob.status, 404);
  assert.equal(unknownJob.body.error, 'job_not_found');

  const wrongMethod = await callHandler(handler, {
    url: '/', method: 'DELETE',
  });
  assert.equal(wrongMethod.status, 404);
  t.after(() => {});
});

test('Subfinder provider starts a job (202), reads it back, and refuses a second job (409)', async (t) => {
  const handler = captureHandler();
  const startedJobs = [];
  t.after(() => {
    for (const job of startedJobs) {
      try {
        if (job.pid && childAlive(job.pid)) process.kill(job.pid, 'SIGKILL');
      } catch {}
      rmSync(path.join(JOBS_DIR, job.id), { recursive: true, force: true });
    }
  });

  const first = await callHandler(handler, {
    url: '/',
    method: 'POST',
    body: JSON.stringify({ domain: 'example.com' }),
  });
  assert.equal(first.status, 202);
  assert.equal(first.body.job.domain, 'example.com');
  assert.equal(first.body.job.status, 'running');
  assert.equal(typeof first.body.job.id, 'string');
  startedJobs.push(first.body.job);

  const readBack = await callHandler(handler, {
    url: `/${first.body.job.id}`,
    method: 'GET',
  });
  assert.equal(readBack.status, 200);
  assert.equal(readBack.body.job.id, first.body.job.id);
  assert.equal(readBack.body.job.domain, 'example.com');

  const second = await callHandler(handler, {
    url: '/',
    method: 'POST',
    body: JSON.stringify({ domain: 'iana.org' }),
  });
  assert.equal(second.status, 409);
  assert.equal(second.body.error, 'subfinder_busy');
  assert.equal(second.body.jobId, first.body.job.id);
});
