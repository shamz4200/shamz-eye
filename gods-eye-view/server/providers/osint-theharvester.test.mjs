import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  osintTheharvesterProxy,
  parseTheharvesterReport,
  parseTheharvesterSummary,
} from './osint-theharvester.js';

// Real theHarvester report.json, captured 2026-12-06 from a live
// `theHarvester -d example.com -b crtsh,certspotter -f ...` run (see
// ~/workspace/shamz-eye/theharvester-build/install.log — 6.06 s, 0
// results: this VM's egress fails both sources with transport-error,
// the same story as Subfinder). The parser test feeds it verbatim,
// plus a populated report in the exact schema theHarvester's
// legacy_reports.json_report() writes (verified against the source),
// so the parse path is proven even when a live VM run returns 0.
const CAPTURED_EMPTY_REPORT =
  '{"cmd":"-d example.com -b crtsh,certspotter -f /tmp/theharvester-smoke.json","hosts":[],"shodan":[]}';

// Synthetic values in the real schema (hosts/emails/ips/vhosts keys,
// sorted JSON): theHarvester groups only exist when non-empty, and
// `shodan` is always present. Values are invented for the parser
// test, not captured findings.
const POPULATED_REPORT = JSON.stringify({
  asns: ['AS16509'],
  cmd: '-d example.com -b crtsh,certspotter -f /tmp/report',
  emails: [
    'admin@example.com',
    'Admin@Example.COM',
    'someone@other.com',
    'not-an-email',
    'admin@example.com',
  ],
  hosts: [
    'www.example.com',
    'mail.example.com',
    'WWW.EXAMPLE.COM',
    'evil.example.com.attacker.com',
    'www.example.com',
  ],
  ips: ['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946', '198.19.0.5'],
  shodan: [],
  urls: ['https://www.example.com/'],
  vhosts: ['blog.example.com', 'example.com'],
});

// Real theHarvester report.jsonl summary lines, captured 2026-12-06
// from the same live runs as the empty report above.
const CAPTURED_SUMMARY_LINES = [
  '{"action_executions":[],"artifacts":[],"completed_at":"2026-12-06T18:56:47.019241Z","counts":{},"evidence_status":"failed","result_count":0,"run_id":"7c3d7fa9-8125-484b-8d31-244435b03e09","source_executions":[{"duration_ms":125.97440000013194,"error_type":null,"result_count":0,"source":"certspotter","status":"failed","stop_reason":"transport-error"},{"duration_ms":4078.1029110000873,"error_type":null,"result_count":0,"source":"crtsh","status":"failed","stop_reason":"transport-error"}],"started_at":"2026-12-06T18:56:42.801944Z","target":"example.com","type":"summary"}',
];

const JOBS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/jobs',
);

function captureHandler() {
  let handler;
  osintTheharvesterProxy().configureServer({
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

test('theHarvester report parsing: real captured empty report is an empty result, not an error', () => {
  assert.deepEqual(parseTheharvesterReport(CAPTURED_EMPTY_REPORT, 'example.com'), {
    emails: [],
    hosts: [],
    ips: [],
  });
});

test('theHarvester report parsing: populated report, deduped, sorted, scoped to the domain', () => {
  assert.deepEqual(parseTheharvesterReport(POPULATED_REPORT, 'example.com'), {
    emails: ['admin@example.com'],
    hosts: [
      'blog.example.com',
      'example.com',
      'mail.example.com',
      'www.example.com',
    ],
    ips: ['2606:2800:220:1:248:1893:25c8:1946', '93.184.216.34'],
  });
});

test('theHarvester report parsing: invalid JSON and non-objects are empty results', () => {
  assert.deepEqual(parseTheharvesterReport('', 'example.com'), {
    emails: [],
    hosts: [],
    ips: [],
  });
  assert.deepEqual(parseTheharvesterReport('not json', 'example.com'), {
    emails: [],
    hosts: [],
    ips: [],
  });
  assert.deepEqual(parseTheharvesterReport('[]', 'example.com'), {
    emails: [],
    hosts: [],
    ips: [],
  });
});

test('theHarvester summary parsing: real captured JSONL gives per-source outcomes', () => {
  assert.deepEqual(
    parseTheharvesterSummary(CAPTURED_SUMMARY_LINES.join('\n')),
    [
      {
        source: 'certspotter',
        status: 'failed',
        stopReason: 'transport-error',
        resultCount: 0,
      },
      {
        source: 'crtsh',
        status: 'failed',
        stopReason: 'transport-error',
        resultCount: 0,
      },
    ],
  );
  assert.deepEqual(parseTheharvesterSummary(''), []);
  assert.deepEqual(parseTheharvesterSummary('not json\n'), []);
});

test('theHarvester provider rejects invalid domains and malformed bodies', async (t) => {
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

test('theHarvester provider starts a job (202), reads it back, refuses a second job (409), and finishes it', async (t) => {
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
  assert.equal(first.body.job.tool, 'theharvester');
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
  assert.equal(second.body.error, 'theharvester_busy');
  assert.equal(second.body.jobId, first.body.job.id);

  // The live run takes ~6 s in this VM (both sources fail transport,
  // 0 results — the expected live behaviour here). Wait for it to
  // settle so the job is verified end to end, not just started.
  let settled = null;
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1000));
    const polled = await callHandler(handler, {
      url: `/${first.body.job.id}`,
      method: 'GET',
    });
    assert.equal(polled.status, 200);
    if (polled.body.job.status !== 'running') {
      settled = polled.body.job;
      break;
    }
  }
  assert.ok(settled, 'job did not settle within 120 s');
  assert.equal(settled.status, 'done');
  assert.deepEqual(settled.results, { emails: [], hosts: [], ips: [] });
  assert.equal(settled.checked, 0);
  assert.deepEqual(
    settled.sources.map((s) => s.source).sort(),
    ['certspotter', 'crtsh'],
  );
});
