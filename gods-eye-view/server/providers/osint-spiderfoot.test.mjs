import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  osintSpiderfootProxy,
  parseSpiderfootEvents,
  parseSpiderfootResults,
  SPIDERFOOT_MODULES,
} from './osint-spiderfoot.js';

// Real SpiderFoot CLI events, captured 2026-12-07 from live
// `spiderfoot-ng -s example.com` runs (see
// ~/workspace/shamz-eye/spiderfoot-build/smoke/): the curated-module
// run finished in ~40 s (exit 0, 38 events); the full `-u passive`
// run was killed at 180 s with 89 events and is the source of the
// crt.sh raw-data event and the PGP email below. Values below are
// verbatim from those captures (generated epochs included); the
// parser test feeds them in the real stream shape — `[` prefix,
// comma-separated objects, the socket warning glued mid-stream —
// so the parse path is proven even when a live VM run returns 0.
const CAPTURED_STREAM = [
  '[',
  JSON.stringify({
    generated: 1796614829,
    type: 'Internet Name',
    data: 'example.com',
    module: 'SpiderFoot UI',
    source: 'example.com',
  }),
  ',\n',
  JSON.stringify({
    generated: 1796614830,
    type: 'Domain Name',
    data: 'example.com',
    module: 'sfp_dnsresolve',
    source: 'example.com',
  }),
  ',\n',
  JSON.stringify({
    generated: 1796614830,
    type: 'IP Address - Internal Network',
    data: '198.18.50.229',
    module: 'sfp_dnsresolve',
    source: 'example.com',
  }),
  'Error trying to connect to socket: closing socket\n',
  JSON.stringify({
    generated: 1796614830,
    type: 'Country Name',
    data: 'United States',
    module: 'sfp_countryname',
    source: 'example.com',
  }),
  ',\n',
  JSON.stringify({
    generated: 1796614832,
    type: 'Public Code Repository',
    data: 'Name: example\nURL: https://github.com/golang/example\nDescription: Go example projects',
    module: 'sfp_github',
    source: 'example.com',
  }),
  ',\n',
  JSON.stringify({
    generated: 1796614833,
    type: 'Internet Name',
    data: 'www.example.com',
    module: 'sfp_urlscan',
    source: 'example.com',
  }),
  ',\n',
  // crt.sh raw-data event (full-passive capture): hostnames live
  // inside the Python-repr data string as common_name / name_value.
  JSON.stringify({
    generated: 1796614628,
    type: 'Raw Data from RIRs/APIs',
    data: "[{'issuer_ca_id': 409703, 'issuer_name': 'C=NL, O=eMudhra BV, CN=EM DV TLS CA - G3B', 'common_name': 'emudhra-lab.example.com', 'name_value': 'emudhra-lab.example.com', 'id': 30003111654}]",
    module: 'sfp_crt',
    source: 'example.com',
  }),
  ',\n',
  JSON.stringify({
    generated: 1796614734,
    type: 'Email Address',
    data: 'mail@example.com',
    module: 'sfp_pgp',
    source: 'example.com',
  }),
  ',\n',
  JSON.stringify({
    generated: 1796614734,
    type: 'Email Address',
    data: 'someone@other.com',
    module: 'sfp_pgp',
    source: 'example.com',
  }),
  ']',
].join('');

// Synthetic populated sample in the exact observed schema. Values
// are invented for the parser test, not captured findings.
const POPULATED_STREAM = [
  '[',
  JSON.stringify({
    generated: 1796615000,
    type: 'Domain Name',
    data: 'example.com',
    module: 'sfp_dnsresolve',
    source: 'example.com',
  }),
  ',\n',
  JSON.stringify({
    generated: 1796615001,
    type: 'Internet Name',
    data: 'mail.example.com',
    module: 'sfp_dnsresolve',
    source: 'example.com',
  }),
  ',\n',
  JSON.stringify({
    generated: 1796615002,
    type: 'Internet Name',
    data: 'MAIL.EXAMPLE.COM',
    module: 'sfp_dnsresolve',
    source: 'example.com',
  }),
  ',\n',
  JSON.stringify({
    generated: 1796615003,
    type: 'Internet Name',
    data: 'evil.example.com.attacker.com',
    module: 'sfp_dnsresolve',
    source: 'example.com',
  }),
  ',\n',
  JSON.stringify({
    generated: 1796615004,
    type: 'Email Address',
    data: 'Admin@Example.COM',
    module: 'sfp_crt',
    source: 'example.com',
  }),
  ',\n',
  JSON.stringify({
    generated: 1796615005,
    type: 'Email Address',
    data: 'not-an-email',
    module: 'sfp_crt',
    source: 'example.com',
  }),
  ',\n',
  JSON.stringify({
    generated: 1796615006,
    type: 'IP Address',
    data: '93.184.216.34',
    module: 'sfp_dnsresolve',
    source: 'example.com',
  }),
  ',\n',
  JSON.stringify({
    generated: 1796615007,
    type: 'IP Address',
    data: '2606:2800:220:1:248:1893:25c8:1946',
    module: 'sfp_dnsresolve',
    source: 'example.com',
  }),
  ',\n',
  JSON.stringify({
    generated: 1796615008,
    type: 'IP Address - Internal Network',
    data: '198.19.0.5',
    module: 'sfp_dnsresolve',
    source: 'example.com',
  }),
  ']',
].join('');

const JOBS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/jobs',
);

function captureHandler() {
  let handler;
  osintSpiderfootProxy().configureServer({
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

test('SpiderFoot uses the curated passive module set (no PGP noise, no blocklist false positives)', () => {
  const modules = SPIDERFOOT_MODULES.split(',');
  assert.ok(modules.includes('sfp_dnsresolve'));
  assert.ok(modules.includes('sfp_crt'));
  assert.ok(modules.includes('sfp_dnsraw'));
  assert.ok(!modules.includes('sfp_pgp'));
  assert.ok(!modules.includes('sfp_cleanbrowsing'));
  assert.ok(!modules.includes('sfp_comodo'));
  assert.ok(!modules.includes('sfp_quad9'));
});

test('SpiderFoot event parsing: real captured stream, warning line skipped, fake-DNS dropped, crt host recovered', () => {
  const events = parseSpiderfootEvents(CAPTURED_STREAM);
  assert.equal(events.length, 9);
  assert.equal(events[0].type, 'Internet Name');
  assert.equal(events[2].data, '198.18.50.229');
  const results = parseSpiderfootResults(CAPTURED_STREAM, 'example.com');
  assert.deepEqual(results, {
    emails: ['mail@example.com'],
    hosts: ['emudhra-lab.example.com', 'example.com', 'www.example.com'],
    ips: [],
    typeCounts: {
      'Internet Name': 2,
      'Domain Name': 1,
      'IP Address - Internal Network': 1,
      'Country Name': 1,
      'Public Code Repository': 1,
      'Raw Data from RIRs/APIs': 1,
      'Email Address': 2,
    },
    eventCount: 9,
  });
});

test('SpiderFoot result parsing: populated stream, deduped, sorted, scoped to the domain', () => {
  assert.deepEqual(
    parseSpiderfootResults(POPULATED_STREAM, 'example.com'),
    {
      emails: ['admin@example.com'],
      hosts: ['example.com', 'mail.example.com'],
      ips: ['2606:2800:220:1:248:1893:25c8:1946', '93.184.216.34'],
      typeCounts: {
        'Domain Name': 1,
        'Internet Name': 3,
        'Email Address': 2,
        'IP Address': 2,
        'IP Address - Internal Network': 1,
      },
      eventCount: 9,
    },
  );
});

test('SpiderFoot result parsing: empty and malformed input are empty results', () => {
  const empty = {
    emails: [],
    hosts: [],
    ips: [],
    typeCounts: {},
    eventCount: 0,
  };
  assert.deepEqual(parseSpiderfootResults('', 'example.com'), empty);
  assert.deepEqual(parseSpiderfootResults('not json', 'example.com'), empty);
  assert.deepEqual(parseSpiderfootResults('[', 'example.com'), empty);
  assert.deepEqual(parseSpiderfootEvents(''), []);
  assert.deepEqual(parseSpiderfootEvents(null), []);
});

test('SpiderFoot provider rejects invalid domains and malformed bodies', async () => {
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
});

test('SpiderFoot provider starts a job (202), reads it back, refuses a second job (409), and finishes it', async (t) => {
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
  assert.equal(first.body.job.tool, 'spiderfoot');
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
  assert.equal(second.body.error, 'spiderfoot_busy');
  assert.equal(second.body.jobId, first.body.job.id);

  // The live curated run takes ~40 s in this VM (see the smoke
  // capture). Wait for it to settle so the job is verified end to
  // end, not just started. The VM's egress returns only fake-DNS
  // addresses, so the expected live result is: hosts found, 0 IPs.
  let settled = null;
  const deadline = Date.now() + 300000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 5000));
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
  assert.ok(settled, 'job did not settle within 300 s');
  assert.equal(settled.status, 'done');
  assert.ok(settled.results.eventCount > 0, 'expected events from the live run');
  assert.ok(
    settled.results.hosts.includes('example.com'),
    'expected example.com in hosts',
  );
  assert.deepEqual(settled.results.ips, []);
  assert.equal(settled.checked, settled.results.hosts.length + settled.results.emails.length);
});
