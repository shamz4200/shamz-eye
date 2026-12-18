import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

// OSINT subdomain enumeration: Subfinder v2.17.0 (projectdiscovery,
// MIT). The binary at ~/workspace/shamz-eye/osint/bin/subfinder is the
// official static release asset (subfinder_2.17.0_linux_amd64.zip,
// verified 2026-12-06); no install step, it runs as-is. On Render the
// Dockerfile fetches the same official release.
//
// ALWAYS pass -duc (disable update check) on every invocation: without
// it Subfinder sends an update check (OS, arch, version, hashed machine
// ID) to the project. No exceptions, including smoke tests.
//
// PASSIVE MODE ONLY. Subfinder queries public passive sources (crt.sh,
// anubis, hackertarget, … — 54 sources, keyless ones by default) and
// never probes the target. A full default-source run takes ~30 s or
// more (measured 2026-12-06: iana.org, 44 subdomains, 30.0 s —
// timeout-capped at the default -timeout 30), so it is an ASYNC JOB:
// POST starts it, GET polls it. One job runs at a time (memory is
// tight). Jobs are state files on disk under
// ~/workspace/shamz-eye/osint/jobs/<id>/, so a VM restart does not
// lose completed results; a job left 'running' with no live process
// reads back as 'interrupted'. The provider passes -timeout 120 so
// slow sources get room; Subfinder's own -max-time (10 min default)
// bounds a hung run.
//
// VM EGRESS CAVEAT (measured 2026-12-06, see
// ~/workspace/shamz-eye/subfinder-build/NOTES.md): Subfinder's passive
// sources are flaky in this VM — direct dials are transparently
// intercepted to the egress proxy (198.19.0.1:3128, proven by an env -i
// run still dialling it) and explicit-proxy CONNECTs get RST or
// 200-then-tarpit, non-deterministically, while plain Go http.Get and
// curl through the same proxy work fine. It is specific to Subfinder's
// client (fastdialer/retryablehttp) + this gateway. On Render (normal
// egress) the sources work. A run that finds nothing therefore returns
// done with [] — 0 results is a valid empty result (exit 0), never an
// error. Only a non-zero exit with no output file at all, or a
// read/parse failure, marks the job 'error'.
//
// ADDRESSES: Subfinder's -json output carries host/input/source only
// (no IPs without -active, which would probe the target). The provider
// resolves A/AAAA for each found subdomain via DNS-over-HTTPS
// (https://dns.google/resolve, no key — the Amass pattern) and attaches
// the REAL addresses. Any 198.18.0.0/15 address is dropped as a
// sandbox artifact (the cell gateway's fake-DNS range). At most 200
// names get the DoH pass (bounded time).
const SUBFINDER_BIN = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/bin/subfinder',
);
const JOBS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/jobs',
);
const DOMAIN_RE =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const DOH_TIMEOUT_MS = 6000;
const DOH_CONCURRENCY = 5;
const MAX_DOH_NAMES = 200;
const DOH_URL = 'https://dns.google/resolve';
// The cell gateway's fake-DNS range (CGNAT/benchmark space): never a
// real subdomain address. Dropped wherever it appears.
const FAKE_NET_RE = /^198\.(18|19)\./;

let currentJobId = null;
let currentChild = null;

function jobDir(id) {
  return path.join(JOBS_DIR, id);
}

function jobFile(id) {
  return path.join(jobDir(id), 'job.json');
}

function outputFile(id) {
  return path.join(jobDir(id), 'subfinder.jsonl');
}

async function readJob(id) {
  try {
    return JSON.parse(await readFile(jobFile(id), 'utf8'));
  } catch {
    return null;
  }
}

async function writeJob(job) {
  await mkdir(jobDir(job.id), { recursive: true });
  await writeFile(jobFile(job.id), JSON.stringify(job, null, 2));
}

function childAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// Parse Subfinder's -json (JSONL) output: one object per line,
// {"host":"www.example.com","input":"example.com","source":"crtsh"}.
// Returns the deduped, sorted subdomain list for the domain. Lines that
// do not parse, or name a host outside the domain, are skipped — the
// file is Subfinder's own output, not user input, and a stray log line
// must never fail the whole job. Exported for the unit test, which feeds
// it real captured output (see osint-subfinder.test.mjs).
export function parseSubfinderJsonl(text, domain) {
  const names = new Set();
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const host =
      typeof entry?.host === 'string' ? entry.host.trim().toLowerCase() : '';
    if (!host || !/^[a-z0-9._-]+$/.test(host)) continue;
    if (host !== domain && !host.endsWith(`.${domain}`)) continue;
    names.add(host);
  }
  return [...names].sort();
}

async function readOutputNames(id, domain) {
  try {
    const text = await readFile(outputFile(id), 'utf8');
    return parseSubfinderJsonl(text, domain);
  } catch {
    return null;
  }
}

async function dohQuery(name, type) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DOH_TIMEOUT_MS);
  try {
    const url = `${DOH_URL}?name=${encodeURIComponent(name)}&type=${type}`;
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) return [];
    const payload = await response.json().catch(() => null);
    const answers = Array.isArray(payload?.Answer) ? payload.Answer : [];
    return answers
      .filter((a) => a && typeof a.data === 'string' && a.type === type)
      .map((a) => a.data.trim())
      .filter((ip) => ip && !FAKE_NET_RE.test(ip));
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

// Resolve A + AAAA for up to MAX_DOH_NAMES names, DOH_CONCURRENCY at a
// time. Returns a Map name -> [addresses].
async function resolveAddresses(names) {
  const results = new Map();
  const queue = names.slice(0, MAX_DOH_NAMES);
  let next = 0;
  async function worker() {
    while (next < queue.length) {
      const name = queue[next++];
      const [a, aaaa] = await Promise.all([
        dohQuery(name, 1),
        dohQuery(name, 28),
      ]);
      const addresses = [...new Set([...a, ...aaaa])];
      if (addresses.length > 0) results.set(name, addresses);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(DOH_CONCURRENCY, queue.length) }, () =>
      worker(),
    ),
  );
  return results;
}

export function osintSubfinderProxy() {
  async function startJob(domain) {
    if (currentJobId) {
      const running = await readJob(currentJobId);
      if (running && running.status === 'running') {
        return { busy: true, jobId: currentJobId };
      }
      currentJobId = null;
      currentChild = null;
    }
    const id = randomUUID();
    const job = {
      id,
      tool: 'subfinder',
      domain,
      status: 'running',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      results: [],
      checked: 0,
      error: null,
    };
    await writeJob(job);
    currentJobId = id;
    const child = spawn(
      SUBFINDER_BIN,
      ['-d', domain, '-duc', '-timeout', '120', '-json', '-o', outputFile(id)],
      { cwd: jobDir(id) },
    );
    currentChild = child;
    job.pid = child.pid ?? null;
    await writeJob(job);
    let stderr = '';
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 64 * 1024) stderr = stderr.slice(-64 * 1024);
    });
    child.on('close', async (code) => {
      const names = await readOutputNames(id, domain);
      const unreadable = names === null;
      const found = unreadable ? [] : names;
      const addresses = await resolveAddresses(found);
      const results = found.map((subdomain) => ({
        subdomain,
        addresses: addresses.get(subdomain) ?? [],
      }));
      const done = {
        ...job,
        status:
          !unreadable && (code === 0 || found.length > 0) ? 'done' : 'error',
        finishedAt: new Date().toISOString(),
        results,
        checked: results.length,
        error:
          !unreadable && (code === 0 || found.length > 0)
            ? null
            : 'subfinder_failed',
      };
      await writeJob(done).catch(() => {});
      if (currentJobId === id) {
        currentJobId = null;
        currentChild = null;
      }
      void stderr;
    });
    child.on('error', async () => {
      await writeJob({
        ...job,
        status: 'error',
        finishedAt: new Date().toISOString(),
        error: 'subfinder_failed',
      }).catch(() => {});
      if (currentJobId === id) {
        currentJobId = null;
        currentChild = null;
      }
    });
    return { busy: false, job };
  }

  async function handler(req, res) {
    const json = (status, value) => {
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(value));
    };
    const url = new URL(req.url, 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean);
    try {
      if (req.method === 'POST' && parts.length === 0) {
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 4096) return json(413, { error: 'request_too_large' });
          chunks.push(chunk);
        }
        let payload;
        try {
          payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          return json(400, { error: 'invalid_json' });
        }
        const domain =
          typeof payload?.domain === 'string'
            ? payload.domain.trim().toLowerCase()
            : '';
        if (!DOMAIN_RE.test(domain)) {
          return json(400, { error: 'invalid_domain' });
        }
        const started = await startJob(domain);
        if (started.busy) {
          return json(409, { error: 'subfinder_busy', jobId: started.jobId });
        }
        return json(202, { job: started.job });
      }
      if (req.method === 'GET' && parts.length === 1) {
        const job = await readJob(parts[0]);
        if (!job) return json(404, { error: 'job_not_found' });
        if (
          job.status === 'running' &&
          job.pid &&
          !childAlive(job.pid)
        ) {
          job.status = 'interrupted';
          await writeJob(job);
        }
        return json(200, { job });
      }
      if (req.method === 'GET' && parts.length === 0) {
        const ids = await readdir(JOBS_DIR).catch(() => []);
        const jobs = [];
        for (const id of ids) {
          const job = await readJob(id);
          // Per-tool lists: the shared jobs dir holds every tool's jobs;
          // only this tool's own jobs are listed (theHarvester pattern).
          if (job && job.tool === 'subfinder') jobs.push(job);
        }
        jobs.sort((a, b) =>
          String(b.startedAt ?? '').localeCompare(String(a.startedAt ?? '')),
        );
        return json(200, { jobs: jobs.slice(0, 10) });
      }
      return json(404, { error: 'not_found' });
    } catch {
      return json(500, { error: 'subfinder_unavailable' });
    }
  }

  return {
    name: 'osint-subfinder',
    configureServer({ middlewares }) {
      middlewares.use('/api/osint/subfinder', handler);
    },
    configurePreviewServer({ middlewares }) {
      middlewares.use('/api/osint/subfinder', handler);
    },
  };
}
