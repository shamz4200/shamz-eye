// OSINT domain intelligence: SpiderFoot 4.4.10 (spiderfoot-ng on PyPI,
// MIT). The tool is installed natively into its own venv at
// ~/workspace/shamz-eye/osint/venv-spiderfoot/ (`pip install
// spiderfoot-ng==4.4.10`, verified 2026-12-07). NEVER `pip install
// spiderfoot` — that PyPI name is a quarantined placeholder (Sep 2026).
// No clone is needed: the PyPI route is verified.
//
// DESIGN (decided 2026-12-07, see spiderfoot-build/NOTES.md): CLI
// JOB QUEUE, the Sherlock/Maigret/Amass/theHarvester pattern.
// (b) sidecar is rejected: the Render free tier is one service on one
// port, and SpiderFoot's own web UI would need its own port, auth and
// a persistent scan DB. (c) link-out to a user-run instance is
// rejected: no hosted instance exists, and it would break the in-app
// tool pattern. The STATE.md scope ("reads scan status via its REST
// API") is satisfied by Shamz Eye's own /api/osint/spiderfoot job API
// below; SpiderFoot's own REST API needs a daemon (option b).
//
// PASSIVE MODE ONLY. The provider runs a CURATED passive module set
// (no API keys needed, verified 2026-12-07 on example.com, ~40 s,
// exit 0): sfp_dnsresolve, sfp_dnsraw, sfp_crt (crt.sh certificate
// transparency), sfp_countryname, sfp_sslcert, sfp_whois, sfp_github,
// sfp_bingsearch, sfp_duckduckgo, sfp_urlscan, sfp_ipinfo,
// sfp_hackertarget. Deliberately EXCLUDED: sfp_pgp (74 events in the
// full-passive capture, 65 junk emails from PGP keyservers) and the
// DNS-blocklist checkers sfp_cleanbrowsing / sfp_comodo / sfp_quad9
// (they flag example.com itself as "Blacklisted" — false-positive
// noise). The full `-u passive` set is also excluded: it ran past
// 180 s on example.com without finishing. The curated set finished
// in ~40 s.
//
// The CLI prints the scan events as a JSON-array-like stream: `[`
// then one JSON object per event, comma-separated, with a non-JSON
// socket warning line glued into the stream mid-run ("Error trying
// to connect to socket: closing socket"). The parser therefore walks
// the text tracking brace depth and string state instead of splitting
// on newlines, so the `[`, commas and warning text are skipped and
// each balanced object parses cleanly.
// Results are grouped into emails / hosts / IPs (same shape as
// theHarvester) plus per-type event counts. A run whose events group
// to nothing returns done with empty groups — 0 grouped results is a
// valid empty result, never an error. But 0 EVENTS is not: a real
// scan always emits the root Internet Name / Domain Name events, and
// SpiderFoot's CLI exits 0 even when the scan status is ERROR-FAILED
// or ABORTED (sf.py polls scanInstanceGet and sys.exit(0) for every
// terminal status), printing just `[]`. Suite 130 (2026-12-11) hit
// exactly that: done with 0 events in ~10 s. A fast 0-event attempt
// is therefore retried once, and a final 0-event run is 'error'
// (spiderfoot_no_events), never done-empty. Jobs are state
// files on disk under ~/workspace/shamz-eye/osint/jobs/<id>/, so a VM
// restart does not lose completed results; a job left 'running' with
// no live process reads back as 'interrupted'. A 4-minute kill timer
// bounds a hung run; if the events file already exists when the timer
// fires, the partial results are kept and the job is marked done with
// partial: true. Each job runs with HOME=<jobdir> so SpiderFoot's
// scan DB (~/.spiderfoot/spiderfoot.db) stays inside the job dir
// instead of growing the shared home.
import { spawn } from 'node:child_process';
import {
  access,
  copyFile,
  mkdir,
  readFile,
  readdir,
  stat,
  writeFile,
} from 'node:fs/promises';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID } from 'node:crypto';

// Curated passive modules (no API keys). See the header comment for
// why this set, and what is excluded.
export const SPIDERFOOT_MODULES = [
  'sfp_dnsresolve',
  'sfp_dnsraw',
  'sfp_crt',
  'sfp_countryname',
  'sfp_sslcert',
  'sfp_whois',
  'sfp_github',
  'sfp_bingsearch',
  'sfp_duckduckgo',
  'sfp_urlscan',
  'sfp_ipinfo',
  'sfp_hackertarget',
].join(',');

const SPIDERFOOT_BIN = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/venv-spiderfoot/bin/spiderfoot-ng',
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
// real result address. Dropped wherever it appears (same as Subfinder /
// theHarvester). The curated example.com run returned only
// 198.18.50.229 / 198.18.50.231 from sfp_dnsresolve — both fake.
const FAKE_NET_RE = /^198\.(18|19)\./;
const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,63}$/;
// crt.sh "Raw Data from RIRs/APIs" events carry hostnames inside a
// Python-repr string: {'common_name': 'emudhra-lab.example.com',
// 'name_value': 'emudhra-lab.example.com', ...}. Recover them; the
// structured Domain Name / Internet Name events are the primary path.
const CRT_HOST_RE = /(?:common_name|name_value)': '([a-z0-9.-]+)'/g;
// A run that has not finished in 4 minutes is killed; partial
// results are kept when the events file already exists. 4 minutes
// is ~4x the slowest clean curated run seen on this VM (~62 s) and
// still inside the 300 s the end-to-end test waits for a job to
// settle: a hung scan (SpiderFoot's 12-module run stalls
// nondeterministically — suite 65 and two quiet-machine re-runs all
// passed 300 s with the scan DB still RUNNING and output stalled,
// while every module alone exits in seconds) must settle as a
// partial done, never wedge the job. The previous 15-minute bound
// let a hung scan outlive the test budget.
const RUN_TIMEOUT_MS = 4 * 60 * 1000;
// A 0-event attempt that ends this fast never really scanned (see the
// header: ERROR-FAILED exits 0 with `[]`); retry it once. A 0-event
// attempt that ran to the 4-minute cap is not retried — the retry
// would double the worst-case job time for no evidence it helps.
const FAST_EMPTY_RETRY_MS = 2 * 60 * 1000;
const MAX_ATTEMPTS = 2;
// SpiderFoot fetches the public-suffix TLD list at scan start
// (sfscan.py: cacheGet('internet_tlds') else optValueToData of
// https://publicsuffix.org/list/effective_tld_names.dat, and a failed
// fetch is ERROR-FAILED before any module runs). The cache lives
// under $HOME/.spiderfoot/cache/<sha224(label)>, and HOME is the
// per-job dir, so every job used to re-fetch it — one transient
// egress failure killed the whole scan in seconds. Seed each job
// from a shared cache copy and harvest it back after the run, so
// only the first-ever scan depends on that fetch. All cache I/O is
// best-effort: a read-only or missing shared dir just means the scan
// fetches as before.
const TLD_CACHE_FILE = createHash('sha224')
  .update('internet_tlds')
  .digest('hex');
const SHARED_TLD_CACHE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/spiderfoot-cache',
  TLD_CACHE_FILE,
);

function jobTldCache(id) {
  return path.join(jobDir(id), '.spiderfoot', 'cache', TLD_CACHE_FILE);
}

async function seedTldCache(id) {
  try {
    const info = await stat(SHARED_TLD_CACHE);
    if (info.size === 0) return;
    await mkdir(path.dirname(jobTldCache(id)), { recursive: true });
    await copyFile(SHARED_TLD_CACHE, jobTldCache(id));
  } catch {
    // No shared cache yet; the scan fetches the list itself.
  }
}

async function harvestTldCache(id) {
  try {
    const info = await stat(jobTldCache(id));
    if (info.size === 0) return;
    await mkdir(path.dirname(SHARED_TLD_CACHE), { recursive: true });
    await copyFile(jobTldCache(id), SHARED_TLD_CACHE);
  } catch {
    // Best-effort only; never fail a job over the cache.
  }
}

let currentJobId = null;
let currentChild = null;

function jobDir(id) {
  return path.join(JOBS_DIR, id);
}

function jobFile(id) {
  return path.join(jobDir(id), 'job.json');
}

function eventsFile(id) {
  return path.join(jobDir(id), 'events.json');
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

// Best-effort kill of the whole scan process group (main process +
// its multiprocessing module workers). No-op when the group is
// already gone.
function killScanGroup(pid, signal) {
  if (!pid) return;
  try {
    process.kill(-pid, signal);
  } catch {
    // Already gone; nothing to kill.
  }
}

// Parse SpiderFoot's CLI JSON output: a JSON-array-like stream (`[`,
// comma-separated objects, `]` on completion) with a non-JSON warning
// line glued into the stream ("Error trying to connect to socket:
// closing socket"). Walks the text tracking brace depth and string /
// escape state, so the `[`, commas and warning text are skipped and
// each balanced object parses. Returns the event objects in order.
// Exported for the unit test, which feeds it the real captured
// example.com output (see osint-spiderfoot.test.mjs).
export function parseSpiderfootEvents(text) {
  const events = [];
  if (typeof text !== 'string') return events;
  let depth = 0;
  let inString = false;
  let escaped = false;
  let start = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (start === -1) {
      if (ch === '{') {
        start = i;
        depth = 1;
        inString = false;
        escaped = false;
      }
      continue;
    }
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try {
          const event = JSON.parse(text.slice(start, i + 1));
          if (event && typeof event === 'object') events.push(event);
        } catch {
          // A malformed object is skipped, never fatal.
        }
        start = -1;
      }
    }
  }
  return events;
}

// Group SpiderFoot events into {emails, hosts, ips} plus per-type
// counts. Emails only when they end @domain; hosts only when they are
// the domain or a subdomain of it; IPs only when they parse and are
// not in the cell gateway's fake-DNS range. crt.sh raw-data hostnames
// are recovered via CRT_HOST_RE. Returns {emails, hosts, ips,
// typeCounts, eventCount}.
export function parseSpiderfootResults(text, domain) {
  const empty = {
    emails: [],
    hosts: [],
    ips: [],
    typeCounts: {},
    eventCount: 0,
  };
  const events = parseSpiderfootEvents(text);
  if (events.length === 0) return empty;
  const emails = new Set();
  const hosts = new Set();
  const ips = new Set();
  const typeCounts = {};
  for (const event of events) {
    const type = typeof event.type === 'string' ? event.type : '';
    const data = typeof event.data === 'string' ? event.data.trim() : '';
    if (type) typeCounts[type] = (typeCounts[type] ?? 0) + 1;
    if (!data) continue;
    if (
      type === 'Email Address' ||
      type === 'Email Address - Generic' ||
      type === 'Affiliate - Email Address'
    ) {
      const email = data.toLowerCase();
      if (EMAIL_RE.test(email) && email.endsWith(`@${domain}`))
        emails.add(email);
    } else if (
      type === 'Domain Name' ||
      type === 'Internet Name' ||
      type === 'Host Name' ||
      type === 'Affiliate - Domain Name' ||
      type === 'Affiliate - Internet Name'
    ) {
      const host = data.toLowerCase();
      if (/^[a-z0-9.-]+$/.test(host) && (host === domain || host.endsWith(`.${domain}`)))
        hosts.add(host);
    } else if (type.startsWith('IP Address')) {
      if (IP_RE.test(data) && !FAKE_NET_RE.test(data)) ips.add(data);
    } else if (type === 'Raw Data from RIRs/APIs') {
      for (const match of data.matchAll(CRT_HOST_RE)) {
        const host = match[1].toLowerCase();
        if (host === domain || host.endsWith(`.${domain}`)) hosts.add(host);
      }
    }
  }
  return {
    emails: [...emails].sort(),
    hosts: [...hosts].sort(),
    ips: [...ips].sort(),
    typeCounts,
    eventCount: events.length,
  };
}

async function readResults(id, domain) {
  try {
    const text = await readFile(eventsFile(id), 'utf8');
    return parseSpiderfootResults(text, domain);
  } catch {
    return null;
  }
}

export function osintSpiderfootProxy() {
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
      await access(SPIDERFOOT_BIN);
    } catch {
      return { unavailable: true };
    }
    const id = randomUUID();
    const job = {
      id,
      tool: 'spiderfoot',
      domain,
      status: 'running',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      results: { emails: [], hosts: [], ips: [], typeCounts: {}, eventCount: 0 },
      checked: 0,
      partial: false,
      error: null,
      attempts: 0,
    };
    await writeJob(job);
    currentJobId = id;

    // One scan attempt. A fast 0-event attempt (SpiderFoot
    // ERROR-FAILED exits 0 with `[]` — see header) relaunches once
    // under the same job id, so the busy/409 semantics and the job
    // the caller polls never change; only job.pid/attempts move.
    async function launch(attempt) {
      job.attempts = attempt;
      await seedTldCache(id);
      const attemptStartedAt = Date.now();
      const child = spawn(
        SPIDERFOOT_BIN,
        ['-s', domain, '-m', SPIDERFOOT_MODULES, '-o', 'json', '-q'],
        {
          cwd: jobDir(id),
          // SpiderFoot keeps its scan DB under $HOME/.spiderfoot; point
          // HOME at the job dir so each job's DB stays inside the job.
          // PYTHONUNBUFFERED: stdout is a pipe, so Python would
          // block-buffer the event stream; a scan killed at the
          // 4-minute cap then loses every buffered event and the
          // partial-results design below reads an empty file and
          // marks the job 'error' (suites 128/129 + alone rerun,
          // 2026-12-11: 'error' at exactly 240 s, 0 events parsed,
          // while a clean run streams ~140 KB by 20 s and finishes
          // ~55 s). Unbuffered, events reach the file as produced.
          env: { ...process.env, HOME: jobDir(id), PYTHONUNBUFFERED: '1' },
          // Detached process group: SpiderFoot forks multiprocessing
          // module workers that inherit stdio. Killing only the main
          // pid leaves them holding the pipes, so 'close' never fires
          // and the job wedges (suite 65: a hung module worker held
          // the scan past the 300 s test deadline and stalled the
          // whole suite). The group lets the timeout and the exit
          // handler kill the whole scan tree. stdin is ignored —
          // the CLI never reads it.
          detached: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      );
      currentChild = child;
      job.pid = child.pid ?? null;
      await writeJob(job);
      // Stream stdout straight to the events file — a scan emits
      // hundreds of KB of JSON; never buffer it in memory.
      const out = createWriteStream(eventsFile(id));
      child.stdout?.pipe(out);
      let stderr = '';
      child.stderr?.on('data', (chunk) => {
        stderr += chunk.toString('utf8');
        if (stderr.length > 64 * 1024) stderr = stderr.slice(-64 * 1024);
      });
      let timedOut = false;
      let killTimer = null;
      const timer = setTimeout(() => {
        timedOut = true;
        killScanGroup(child.pid, 'SIGTERM');
        // Stragglers that ignore SIGTERM get SIGKILL after a grace
        // period; without this a hung module worker holds stdio open
        // and the job never settles.
        killTimer = setTimeout(() => killScanGroup(child.pid, 'SIGKILL'), 10000);
        killTimer.unref?.();
      }, RUN_TIMEOUT_MS);
      timer.unref?.();
      let settled = false;
      // The main process exiting does not end the scan tree: module
      // workers may linger holding stdio, which would delay 'close'
      // indefinitely. Terminate stragglers on exit so 'close' follows
      // promptly and the job settles with the partial results. Workers
      // that ignore SIGTERM get SIGKILL after the same grace period the
      // kill timer uses; without it a stuck worker wedges the job until
      // the 4-minute timer fires (suite 99 rerun: the main pid was dead
      // at 243 s while the job was still 'running').
      child.on('exit', () => {
        killScanGroup(child.pid, 'SIGTERM');
        killTimer = setTimeout(() => killScanGroup(child.pid, 'SIGKILL'), 10000);
        killTimer.unref?.();
      });
      child.on('close', async (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (killTimer) clearTimeout(killTimer);
        // Wait for the events file to flush before reading it back:
        // 'close' can fire while the write stream still holds queued
        // chunks, and reading then parses a truncated/empty file.
        await new Promise((resolve) => out.end(resolve));
        await harvestTldCache(id);
        const parsed = await readResults(id, domain);
        const unreadable = parsed === null;
        const results = unreadable
          ? { emails: [], hosts: [], ips: [], typeCounts: {}, eventCount: 0 }
          : parsed;
        const elapsedMs = Date.now() - attemptStartedAt;
        // Fast + 0 events = the scan never ran (ERROR-FAILED exits
        // 0; see header). Retry once under the same job. The events
        // file is truncated by the next attempt's write stream.
        if (
          attempt < MAX_ATTEMPTS &&
          !timedOut &&
          results.eventCount === 0 &&
          elapsedMs < FAST_EMPTY_RETRY_MS
        ) {
          await launch(attempt + 1);
          return;
        }
        const total =
          results.emails.length + results.hosts.length + results.ips.length;
        // Done requires at least one event: grouped-empty with
        // events is a valid empty result, but 0 events means no
        // scan happened (root events are always emitted), whatever
        // the exit code says.
        const ok = !unreadable && results.eventCount > 0;
        const done = {
          ...job,
          status: ok ? 'done' : 'error',
          finishedAt: new Date().toISOString(),
          results,
          checked: total,
          partial: timedOut && ok,
          exitCode: code,
          timedOut,
          attempts: attempt,
          // Evidence for the next failure, capped and with the job
          // dir path stripped; stderr used to be discarded, which
          // left suite 130's fast fail with no trace at all.
          stderrTail: stderr
            .slice(-4000)
            .split(jobDir(id))
            .join('<job>'),
          error: ok
            ? null
            : timedOut
              ? 'spiderfoot_timeout'
              : results.eventCount === 0
                ? 'spiderfoot_no_events'
                : 'spiderfoot_failed',
        };
        await writeJob(done).catch(() => {});
        if (currentJobId === id) {
          currentJobId = null;
          currentChild = null;
        }
      });
      child.on('error', async () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (killTimer) clearTimeout(killTimer);
        out.end();
        await writeJob({
          ...job,
          status: 'error',
          finishedAt: new Date().toISOString(),
          attempts: attempt,
          error: 'spiderfoot_failed',
        }).catch(() => {});
        if (currentJobId === id) {
          currentJobId = null;
          currentChild = null;
        }
      });
    }

    await launch(1);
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
          return json(503, { error: 'spiderfoot_unavailable' });
        }
        if (started.busy) {
          return json(409, {
            error: 'spiderfoot_busy',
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
          !childAlive(job.pid) &&
          // Only a job this process does NOT own may be declared
          // interrupted on read: an owned job's close handler / kill
          // timer still owns settlement, and the main pid can die
          // while module workers linger holding stdio (suite 99
          // rerun: a poll at 243 s read 'interrupted' for a job the
          // 4-minute timer would have settled as partial done at
          // ~250 s). Orphaned jobs — e.g. after a VM restart, when
          // this process never spawned the scan — are the ones this
          // rewrite is for.
          currentJobId !== parts[0]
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
          if (job && job.tool === 'spiderfoot') jobs.push(job);
        }
        jobs.sort((a, b) =>
          String(b.startedAt ?? '').localeCompare(String(a.startedAt ?? '')),
        );
        return json(200, { jobs: jobs.slice(0, 10) });
      }
      return json(404, { error: 'not_found' });
    } catch {
      return json(500, { error: 'spiderfoot_unavailable' });
    }
  }

  return {
    name: 'osint-spiderfoot',
    configureServer({ middlewares }) {
      middlewares.use('/api/osint/spiderfoot', handler);
    },
    configurePreviewServer({ middlewares }) {
      middlewares.use('/api/osint/spiderfoot', handler);
    },
  };
}
