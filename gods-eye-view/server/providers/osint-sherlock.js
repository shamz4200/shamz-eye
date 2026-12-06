import { spawn } from 'node:child_process';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

// OSINT username search: Sherlock 0.16.2 (verified 2026-12-05 in a venv at
// ~/workspace/shamz-eye/osint/venv — the system Python ignores user
// site-packages, so the venv is the install). Sherlock checks hundreds of
// sites and takes several minutes, so a search is an ASYNC JOB: POST starts
// it, GET polls it. One job runs at a time (memory is tight, and Sherlock
// is rate-limited by the sites it queries). Jobs are state files on disk
// under ~/workspace/shamz-eye/osint/jobs/<id>/, so a VM restart does not
// lose completed results; a job left 'running' with no live process reads
// back as 'interrupted'.
// NOTE: in sherlock 0.16.2, --json is the INPUT sites file, not output.
// Results come from stdout lines "[+] Site: URL" plus the .txt file.
const SHERLOCK_BIN = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/venv/bin/sherlock',
);
const JOBS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/jobs',
);
const USERNAME_RE = /^[A-Za-z0-9_.\-]{1,64}$/;
const SHERLOCK_TIMEOUT_S = 8;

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

function parseFound(stdout) {
  const results = [];
  for (const line of stdout.split('\n')) {
    const match = line.match(/^\[\+\]\s+(?:\[[^\]]+\]\s+)?(.+?):\s+(https?:\/\/\S+)/);
    if (match) results.push({ site: match[1].trim(), url: match[2].trim() });
  }
  return results;
}

function childAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

export function osintSherlockProxy() {
  async function startJob(username) {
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
      tool: 'sherlock',
      username,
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
      SHERLOCK_BIN,
      [username, '--timeout', String(SHERLOCK_TIMEOUT_S), '--no-color', '--txt'],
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
      const results = parseFound(stdout);
      const done = {
        ...job,
        status: code === 0 || results.length > 0 ? 'done' : 'error',
        finishedAt: new Date().toISOString(),
        results,
        checked: results.length,
        error: code === 0 || results.length > 0 ? null : 'sherlock_failed',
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
        error: 'sherlock_failed',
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
        const started = await startJob(username);
        if (started.busy) {
          return json(409, { error: 'sherlock_busy', jobId: started.jobId });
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
          if (job && job.tool === 'sherlock') jobs.push(job);
        }
        jobs.sort((a, b) =>
          String(b.startedAt ?? '').localeCompare(String(a.startedAt ?? '')),
        );
        return json(200, { jobs: jobs.slice(0, 10) });
      }
      return json(404, { error: 'not_found' });
    } catch {
      return json(500, { error: 'sherlock_unavailable' });
    }
  }

  return {
    name: 'osint-sherlock',
    configureServer({ middlewares }) {
      middlewares.use('/api/osint/sherlock', handler);
    },
    configurePreviewServer({ middlewares }) {
      middlewares.use('/api/osint/sherlock', handler);
    },
  };
}
