import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

// OSINT username dossier: Maigret 0.6.7 (verified 2026-12-06 in its own
// venv at ~/workspace/shamz-eye/osint/venv-maigret — separate from the
// Sherlock/Holehe venv to avoid dependency conflicts). Maigret checks the
// top 500 sites by default and takes several minutes, so a search is an
// ASYNC JOB: POST starts it, GET polls it. One job runs at a time (memory
// is tight, and Maigret is rate-limited by the sites it queries). Jobs are
// state files on disk under ~/workspace/shamz-eye/osint/jobs/<id>/, so a VM
// restart does not lose completed results; a job left 'running' with no
// live process reads back as 'interrupted'.
// NEVER pass --ai: it sends findings to an OpenAI-compatible API.
// Maigret fetches an auto-updated site DB from GitHub on each run.
// Results come from the simple JSON report it writes to reports/
// (report_<username>_simple.json), keyed by site; stdout "[+] Site: URL"
// lines are the fallback if the report is missing. Maigret also recurses
// into usernames it extracts, writing one report per discovered username;
// those names are returned as linkedUsernames.
const MAIGRET_BIN = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/venv-maigret/bin/maigret',
);
const JOBS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/jobs',
);
const USERNAME_RE = /^[A-Za-z0-9_.\-]{1,64}$/;
const DEFAULT_TOP_SITES = 500;
const MIN_TOP_SITES = 10;
const MAX_TOP_SITES = 500;
// Profile fields worth showing in the panel, in order. Everything else
// Maigret extracts (image URLs, extractor internals, long link dumps) is
// dropped so a job file stays small.
const PROFILE_FIELDS = [
  'fullname',
  'bio',
  'channel_url',
  'created_at',
  'follower_count',
  'views_count',
  'videos_count',
  'location',
  'website',
];
const MAX_FIELD_CHARS = 300;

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

function pruneProfileData(ids) {
  if (!ids || typeof ids !== 'object') return null;
  const data = {};
  for (const field of PROFILE_FIELDS) {
    const value = ids[field];
    if (typeof value === 'string' && value.trim() !== '') {
      data[field] =
        value.length > MAX_FIELD_CHARS
          ? `${value.slice(0, MAX_FIELD_CHARS)}…`
          : value;
    } else if (typeof value === 'number' || typeof value === 'boolean') {
      data[field] = value;
    }
  }
  return Object.keys(data).length > 0 ? data : null;
}

function parseStdoutFound(stdout) {
  const results = [];
  for (const line of stdout.split('\n')) {
    const match = line.match(
      /^\[\+\]\s+(?:\[[^\]]+\]\s+)?(.+?):\s+(https?:\/\/\S+)/,
    );
    if (match) results.push({ site: match[1].trim(), url: match[2].trim() });
  }
  return results;
}

async function parseReport(jobId, username) {
  const reportPath = path.join(
    jobDir(jobId),
    'reports',
    `report_${username}_simple.json`,
  );
  let report;
  try {
    report = JSON.parse(await readFile(reportPath, 'utf8'));
  } catch {
    return null;
  }
  const results = [];
  for (const [site, entry] of Object.entries(report)) {
    const status = entry?.status;
    if (status?.status !== 'Claimed') continue;
    const url = entry.url_user || status.url || entry.url_probe || null;
    if (!url) continue;
    const result = { site, url };
    const data = pruneProfileData(status.ids);
    if (data) result.data = data;
    results.push(result);
  }
  let linkedUsernames = [];
  try {
    const names = await readdir(path.join(jobDir(jobId), 'reports'));
    linkedUsernames = names
      .map((name) => name.match(/^report_(.+)_simple\.json$/))
      .filter(Boolean)
      .map((match) => match[1])
      .filter((name) => name !== username)
      .sort();
  } catch {
    linkedUsernames = [];
  }
  return { results, linkedUsernames };
}

function childAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function osintMaigretProxy() {
  async function startJob(username, topSites) {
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
      tool: 'maigret',
      username,
      topSites,
      status: 'running',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      results: [],
      linkedUsernames: [],
      checked: 0,
      error: null,
    };
    await writeJob(job);
    currentJobId = id;
    const child = spawn(
      MAIGRET_BIN,
      [
        username,
        '--top-sites',
        String(topSites),
        '--no-color',
        '--no-progressbar',
        '-J',
        'simple',
      ],
      { cwd: jobDir(id) },
    );
    currentChild = child;
    job.pid = child.pid ?? null;
    await writeJob(job);
    let stdout = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
      if (stdout.length > 4 * 1024 * 1024) stdout = stdout.slice(-4 * 1024 * 1024);
    });
    child.stderr.on('data', () => {});
    child.on('close', async (code) => {
      const parsed = await parseReport(id, username);
      const results =
        parsed?.results ?? parseStdoutFound(stdout);
      const done = {
        ...job,
        status: code === 0 || results.length > 0 ? 'done' : 'error',
        finishedAt: new Date().toISOString(),
        results,
        linkedUsernames: parsed?.linkedUsernames ?? [],
        checked: results.length,
        error: code === 0 || results.length > 0 ? null : 'maigret_failed',
      };
      await writeJob(done).catch(() => {});
      if (currentJobId === id) {
        currentJobId = null;
        currentChild = null;
      }
    });
    child.on('error', async () => {
      await writeJob({
        ...job,
        status: 'error',
        finishedAt: new Date().toISOString(),
        error: 'maigret_failed',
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
        const username = payload?.username;
        if (typeof username !== 'string' || !USERNAME_RE.test(username)) {
          return json(400, { error: 'invalid_username' });
        }
        let topSites = DEFAULT_TOP_SITES;
        if (payload?.topSites !== undefined) {
          if (
            !Number.isInteger(payload.topSites) ||
            payload.topSites < MIN_TOP_SITES ||
            payload.topSites > MAX_TOP_SITES
          ) {
            return json(400, { error: 'invalid_top_sites' });
          }
          topSites = payload.topSites;
        }
        const started = await startJob(username, topSites);
        if (started.busy) {
          return json(409, { error: 'maigret_busy', jobId: started.jobId });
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
          if (job && job.tool === 'maigret') jobs.push(job);
        }
        jobs.sort((a, b) =>
          String(b.startedAt ?? '').localeCompare(String(a.startedAt ?? '')),
        );
        return json(200, { jobs: jobs.slice(0, 10) });
      }
      return json(404, { error: 'not_found' });
    } catch {
      return json(500, { error: 'maigret_unavailable' });
    }
  }

  return {
    name: 'osint-maigret',
    configureServer({ middlewares }) {
      middlewares.use('/api/osint/maigret', handler);
    },
    configurePreviewServer({ middlewares }) {
      middlewares.use('/api/osint/maigret', handler);
    },
  };
}
