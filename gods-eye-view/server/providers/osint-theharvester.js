import { spawn } from 'node:child_process';
import { access, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

// OSINT domain intelligence: theHarvester 5.0.0 (laramies/theHarvester,
// MIT). The tool is installed natively from the approved clone at
// ~/workspace/shamz-eye/osint/theHarvester-src/ (commit 6879577,
// $shamz approved the clone install 2026-12-06 02:19 GMT) with
// `uv sync` (Python 3.14, uv 0.13.13, verified 2026-12-06). The
// provider shells out to the venv binary directly — NOT `uv run`
// (uv is only needed at install time) and NOT theHarvester's REST
// API (that needs a harvestview daemon + API key file; the CLI
// matches the Subfinder/Sherlock pattern and needs no daemon).
// NEVER pip install the `theHarvester` package (0.0.1 stub, no binary).
//
// PASSIVE MODE ONLY. The provider runs `-b crtsh,certspotter` — two
// P0 passive certificate-transparency sources that need no API key
// and never contact the target directly. A run takes minutes on
// slow networks (measured in this VM: ~6 s, but both sources failed
// with transport-error — see the VM EGRESS CAVEAT below), so it is
// an ASYNC JOB: POST starts it, GET polls it. One job runs at a time
// (memory is tight). Jobs are state files on disk under
// ~/workspace/shamz-eye/osint/jobs/<id>/, so a VM restart does not
// lose completed results; a job left 'running' with no live process
// reads back as 'interrupted'. A 10-minute kill timer bounds a hung
// run; if the report file already exists when the timer fires, the
// partial results are kept (theHarvester's own philosophy) and the
// job is marked done with partial: true.
//
// `-f <jobdir>/report` writes report.json (grouped legacy report:
// {cmd, ips?, emails?, hosts, vhosts?, urls?, asns?, ...}) plus
// report.jsonl (a run summary with per-source executions) and
// report.xml. The provider parses report.json into emails / hosts /
// IPs grouped, and report.jsonl's summary into per-source outcomes
// (status + stop_reason), reported plainly like Holehe's rateLimited
// list — a source that rate-limits or fails transport shows up by
// name instead of silently vanishing.
//
// VM EGRESS CAVEAT (measured 2026-12-06, see
// ~/workspace/shamz-eye/theharvester-build/NOTES.md): theHarvester's
// sources fail in this VM — both crtsh and certspotter report
// "transport-error" (same gateway story as Subfinder's flaky passive
// sources). A run that finds nothing therefore returns done with
// empty groups — 0 results is a valid empty result (exit 0), never
// an error. Only a non-zero exit with no report file at all, or a
// read/parse failure, marks the job 'error'. On Render (normal
// egress) the sources work. Parsing is verified against fixtures
// built from the real captured report shape in a unit test, so the
// parse path is proven even when a live VM run returns 0.
const THEHARVESTER_BIN = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/theHarvester-src/.venv/bin/theHarvester',
);
const JOBS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/jobs',
);
const DOMAIN_RE =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const IP_RE =
  /^(?:(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)\.){3}(?:25[0-5]|2[0-4][0-9]|[01]?[0-9][0-9]?)$|^[0-9a-fA-F:]+$/;
// The cell gateway's fake-DNS range (CGNAT/benchmark space): never a
// real result address. Dropped wherever it appears (same as Subfinder).
const FAKE_NET_RE = /^198\.(18|19)\./;
// A run that has not finished in 10 minutes is killed; partial
// results are kept when the report file already exists.
const RUN_TIMEOUT_MS = 10 * 60 * 1000;

let currentJobId = null;
let currentChild = null;

function jobDir(id) {
  return path.join(JOBS_DIR, id);
}

function jobFile(id) {
  return path.join(jobDir(id), 'job.json');
}

function reportFile(id) {
  return path.join(jobDir(id), 'report.json');
}

function summaryFile(id) {
  return path.join(jobDir(id), 'report.jsonl');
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

// Parse theHarvester's grouped JSON report (report.json): keys are
// present only when non-empty, except `hosts` (always present when
// hostname collection is enabled) and `shodan` (always present).
// Returns {emails, hosts, ips} — all sorted, deduped. Hostnames are
// kept only when they are the domain or a subdomain of it; emails
// only when they end @domain; IPs only when they parse and are not
// in the cell gateway's fake-DNS range. `vhosts` merge into hosts.
// Exported for the unit test, which feeds it the real captured
// report shape (see osint-theharvester.test.mjs).
export function parseTheharvesterReport(text, domain) {
  const empty = { emails: [], hosts: [], ips: [] };
  let report;
  try {
    report = JSON.parse(text);
  } catch {
    return empty;
  }
  if (!report || typeof report !== 'object') return empty;
  const emails = new Set();
  if (Array.isArray(report.emails)) {
    for (const raw of report.emails) {
      const email =
        typeof raw === 'string' ? raw.trim().toLowerCase() : '';
      if (!email) continue;
      if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,63}$/.test(email)) continue;
      if (!email.endsWith(`@${domain}`)) continue;
      emails.add(email);
    }
  }
  const hosts = new Set();
  for (const key of ['hosts', 'vhosts']) {
    if (!Array.isArray(report[key])) continue;
    for (const raw of report[key]) {
      const host = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
      if (!host || !/^[a-z0-9._-]+$/.test(host)) continue;
      if (host !== domain && !host.endsWith(`.${domain}`)) continue;
      hosts.add(host);
    }
  }
  const ips = new Set();
  if (Array.isArray(report.ips)) {
    for (const raw of report.ips) {
      const ip = typeof raw === 'string' ? raw.trim() : '';
      if (!ip || !IP_RE.test(ip)) continue;
      if (FAKE_NET_RE.test(ip)) continue;
      ips.add(ip);
    }
  }
  return {
    emails: [...emails].sort(),
    hosts: [...hosts].sort(),
    ips: [...ips].sort(),
  };
}

// Parse theHarvester's JSONL run summary (report.jsonl): one summary
// record with source_executions [{source, status, stop_reason,
// result_count, duration_ms}]. Returns the per-source outcomes, or
// [] when the file is missing/unparseable — a missing summary never
// fails the job, it just means no source notes.
export function parseTheharvesterSummary(text) {
  const outcomes = [];
  if (typeof text !== 'string') return outcomes;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      continue;
    }
    if (record?.type !== 'summary') continue;
    if (!Array.isArray(record.source_executions)) continue;
    for (const exec of record.source_executions) {
      if (!exec || typeof exec.source !== 'string') continue;
      outcomes.push({
        source: exec.source,
        status: typeof exec.status === 'string' ? exec.status : 'unknown',
        stopReason:
          typeof exec.stop_reason === 'string' ? exec.stop_reason : null,
        resultCount:
          typeof exec.result_count === 'number' ? exec.result_count : 0,
      });
    }
  }
  return outcomes;
}

async function readReport(id, domain) {
  try {
    const text = await readFile(reportFile(id), 'utf8');
    return parseTheharvesterReport(text, domain);
  } catch {
    return null;
  }
}

async function readSummary(id) {
  try {
    const text = await readFile(summaryFile(id), 'utf8');
    return parseTheharvesterSummary(text);
  } catch {
    return [];
  }
}

export function osintTheharvesterProxy() {
  async function startJob(domain) {
    if (currentJobId) {
      const running = await readJob(currentJobId);
      if (running && running.status === 'running') {
        return { busy: true, jobId: currentJobId };
      }
      currentJobId = null;
      currentChild = null;
    }
    try {
      await access(THEHARVESTER_BIN);
    } catch {
      return { unavailable: true };
    }
    const id = randomUUID();
    const job = {
      id,
      tool: 'theharvester',
      domain,
      status: 'running',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      results: { emails: [], hosts: [], ips: [] },
      sources: [],
      checked: 0,
      partial: false,
      error: null,
    };
    await writeJob(job);
    currentJobId = id;
    const child = spawn(
      THEHARVESTER_BIN,
      [
        '-d',
        domain,
        '-b',
        'crtsh,certspotter',
        '-f',
        path.join(jobDir(id), 'report'),
      ],
      { cwd: jobDir(id) },
    );
    currentChild = child;
    job.pid = child.pid ?? null;
    await writeJob(job);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        child.kill('SIGTERM');
      } catch {
        // Already gone; the close handler settles the job.
      }
    }, RUN_TIMEOUT_MS);
    timer.unref?.();
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      if (stdout.length > 64 * 1024) stdout = stdout.slice(-64 * 1024);
    });
    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
      if (stderr.length > 64 * 1024) stderr = stderr.slice(-64 * 1024);
    });
    child.on('close', async (code) => {
      clearTimeout(timer);
      const parsed = await readReport(id, domain);
      const unreadable = parsed === null;
      const results = unreadable
        ? { emails: [], hosts: [], ips: [] }
        : parsed;
      const sources = await readSummary(id);
      const total =
        results.emails.length + results.hosts.length + results.ips.length;
      const ok = !unreadable && (code === 0 || total > 0);
      const done = {
        ...job,
        status: ok ? 'done' : 'error',
        finishedAt: new Date().toISOString(),
        results,
        sources,
        checked: total,
        partial: timedOut && ok,
        error: ok
          ? null
          : timedOut
            ? 'theharvester_timeout'
            : 'theharvester_failed',
      };
      await writeJob(done).catch(() => {});
      if (currentJobId === id) {
        currentJobId = null;
        currentChild = null;
      }
      void stdout;
      void stderr;
    });
    child.on('error', async () => {
      clearTimeout(timer);
      await writeJob({
        ...job,
        status: 'error',
        finishedAt: new Date().toISOString(),
        error: 'theharvester_failed',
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
        if (started.unavailable) {
          return json(503, { error: 'theharvester_unavailable' });
        }
        if (started.busy) {
          return json(409, {
            error: 'theharvester_busy',
            jobId: started.jobId,
          });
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
          if (job && job.tool === 'theharvester') jobs.push(job);
        }
        jobs.sort((a, b) =>
          String(b.startedAt ?? '').localeCompare(String(a.startedAt ?? '')),
        );
        return json(200, { jobs: jobs.slice(0, 10) });
      }
      return json(404, { error: 'not_found' });
    } catch {
      return json(500, { error: 'theharvester_unavailable' });
    }
  }

  return {
    name: 'osint-theharvester',
    configureServer({ middlewares }) {
      middlewares.use('/api/osint/theharvester', handler);
    },
    configurePreviewServer({ middlewares }) {
      middlewares.use('/api/osint/theharvester', handler);
    },
  };
}
