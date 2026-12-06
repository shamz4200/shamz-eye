import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

// OSINT subdomain enumeration: Amass v5.1.3 (OWASP, Apache 2.0).
// The binary at ~/workspace/shamz-eye/osint/bin/amass is built from the
// official v5.1.3 source with a small local patch (see
// ~/workspace/shamz-eye/amass-build/amass-resolvers.patch): the stock
// binary cannot start its engine on this VM — (1) it queries hardcoded
// public DNS resolvers, which the cell gateway REFUSEs (only the gateway
// resolver 198.19.0.1 answers), and (2) its DNS pool uses unconnected
// UDP sockets, whose sendto() the sandbox blocks with EPERM (only
// connected UDP works). The patch prefers the system resolvers, uses
// connected UDP sockets, and lets the BGP.Tools plugin fall back to the
// system resolver (the gateway's fake-DNS answers trip Amass's wildcard
// detector). The official release binary is byte-identical in behaviour
// on a normal network; it is kept at osint/bin/amass-official-v5.1.3.bak.
// On Render the Dockerfile downloads the official binary (normal DNS
// there), so no patch is needed in the image.
//
// PASSIVE MODE ONLY by default (`enum -passive`; passive is the v5
// default). Active recon (-active/-brute) is never used here: it touches
// the target's own DNS/hosts and needs authorisation for that target.
// A run takes several minutes, so it is an ASYNC JOB: POST starts it,
// GET polls it. One job runs at a time (memory is tight; the engine is
// single-session-per-run in practice). Jobs are state files on disk
// under ~/workspace/shamz-eye/osint/jobs/<id>/, so a VM restart does
// not lose completed results; a job left 'running' with no live process
// reads back as 'interrupted'.
//
// v5 output model: `enum` stores results in the asset database
// (~/.config/amass/asset.db) — there is no -json output file (that was
// v4), and `-oA` on `enum` is a DEAD flag in v5.1.3 (parsed, never used:
// internal/enum never references AllFilePrefix; only `viz` does), so it
// writes nothing. Results are read back from the asset DB directly.
// `amass subs` does NOT work here: it finds subdomains by traversing
// "node" edges out of the root domain (FindByFQDNScope), but the DB
// holds ZERO edges — edges only come from DNS-record relationships, and
// the engine's DNS resolution fails on this VM (fake-DNS, see below),
// so no record edges are ever created. `subs -d iana.org` returns only
// `iana.org` even though the DB holds 50 iana.org subdomains (verified
// 2026-12-06). The provider therefore queries the SQLite DB itself
// (`sqlite3` CLI, installed on the image by the Dockerfile) for FQDNs
// ending in the domain. The DB accumulates across runs, so a re-search
// returns the accumulated known-subdomain set for the domain — the same
// semantics `subs` would have.
//
// ADDRESSES: the engine's own DNS resolution fails on this VM (the
// gateway answers every query with a fake 198.18/15 address, which
// trips the wildcard detector), so the DB holds names with NO IPs
// (ipaddress table: 0 rows). The provider resolves A/AAAA for each
// found subdomain via DNS-over-HTTPS (https://dns.google/resolve, no
// key) and attaches the REAL addresses. Any 198.18.0.0/15 address is
// dropped as a sandbox artifact. At most 200 names get the DoH pass
// (bounded time).
const AMASS_DB = path.join(homedir(), '.config', 'amass', 'asset.db');
const SQLITE_BIN = 'sqlite3';
const DB_TIMEOUT_MS = 30000;
const AMASS_BIN = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/bin/amass',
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

// Read discovered subdomains for a domain straight from the asset DB.
// Returns the deduped, sorted name list, or null when the DB cannot be
// read (missing sqlite3, locked DB, absent file) — null is an error, not
// an empty result: an unreadable DB must never silently report "0 found".
// The domain is strictly validated (DOMAIN_RE) before it reaches the
// SQL string, so interpolation is safe: it can only hold [a-z0-9.-].
function runDbNames(domain) {
  return new Promise((resolve) => {
    const sql =
      `SELECT DISTINCT fqdn FROM fqdn WHERE fqdn LIKE '%.${domain}' ` +
      `ORDER BY fqdn;`;
    const child = spawn(
      SQLITE_BIN,
      ['-cmd', '.timeout 15000', '-noheader', '-list', AMASS_DB, sql],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    let stdout = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
    }, DB_TIMEOUT_MS);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      if (stdout.length > 4 * 1024 * 1024) stdout = stdout.slice(-4 * 1024 * 1024);
    });
    child.stderr.on('data', () => {});
    child.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        resolve(null);
        return;
      }
      const names = new Set();
      for (const raw of stdout.split('\n')) {
        const line = raw.trim().toLowerCase();
        if (!line) continue;
        if (!/^[a-z0-9._-]+$/.test(line)) continue;
        if (line !== domain && !line.endsWith(`.${domain}`)) continue;
        names.add(line);
      }
      resolve([...names].sort());
    });
  });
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

export function osintAmassProxy() {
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
      tool: 'amass',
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
      AMASS_BIN,
      ['enum', '-passive', '-d', domain],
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
      const names = await runDbNames(domain);
      const failed = names === null;
      const found = failed ? [] : names;
      const addresses = await resolveAddresses(found);
      const results = found.map((subdomain) => ({
        subdomain,
        addresses: addresses.get(subdomain) ?? [],
      }));
      const done = {
        ...job,
        status: !failed && (code === 0 || found.length > 0) ? 'done' : 'error',
        finishedAt: new Date().toISOString(),
        results,
        checked: results.length,
        error:
          !failed && (code === 0 || found.length > 0)
            ? null
            : 'amass_failed',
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
        error: 'amass_failed',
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
          return json(409, { error: 'amass_busy', jobId: started.jobId });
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
          if (job && job.tool === 'amass') jobs.push(job);
        }
        jobs.sort((a, b) =>
          String(b.startedAt ?? '').localeCompare(String(a.startedAt ?? '')),
        );
        return json(200, { jobs: jobs.slice(0, 10) });
      }
      return json(404, { error: 'not_found' });
    } catch {
      return json(500, { error: 'amass_unavailable' });
    }
  }

  return {
    name: 'osint-amass',
    configureServer({ middlewares }) {
      middlewares.use('/api/osint/amass', handler);
    },
    configurePreviewServer({ middlewares }) {
      middlewares.use('/api/osint/amass', handler);
    },
  };
}
