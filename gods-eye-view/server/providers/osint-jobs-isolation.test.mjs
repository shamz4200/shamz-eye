import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { osintSherlockProxy } from './osint-sherlock.js';
import { osintMaigretProxy } from './osint-maigret.js';
import { osintAmassProxy } from './osint-amass.js';
import { osintSubfinderProxy } from './osint-subfinder.js';
import { osintReverseImageProxy } from './osint-reverse-image.js';
import { osintTheharvesterProxy } from './osint-theharvester.js';

// Fix 1 (2026-12-06 sweep): Sherlock, Maigret, Amass and Subfinder shared
// the osint/jobs store with no tool field or filter, so every tool's list
// returned the identical jobs — a Subfinder error job showed in Sherlock's
// panel (and Maigret's and Amass's). theHarvester already wrote a `tool`
// field and filtered its list on it; the four providers now do the same.
// These tests use the REAL job files in the real jobs dir (not a mock
// store), so a filter that hides the store cannot pass them. Seeded jobs
// carry the freshest timestamps and lexicographically-high ids, so they sit
// at the top of every provider's (startedAt-desc, top-10) list even with
// the 30+ real jobs already in the dir. Everything seeded is removed in
// t.after.
const JOBS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/jobs',
);

const PROVIDERS = [
  { tool: 'sherlock', factory: osintSherlockProxy },
  { tool: 'maigret', factory: osintMaigretProxy },
  { tool: 'amass', factory: osintAmassProxy },
  { tool: 'subfinder', factory: osintSubfinderProxy },
  { tool: 'theharvester', factory: osintTheharvesterProxy },
  { tool: 'reverse-image', factory: osintReverseImageProxy },
];

function captureHandler(factory) {
  let handler;
  factory().configureServer({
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

// Seed one finished job per tool, in the exact shape startJob writes, plus
// one legacy job with NO tool field (the pre-fix shape — e.g. the real
// f5051b38 Subfinder error job that leaked into every panel).
function seedJobs() {
  const now = Date.now();
  const seeded = [];
  const tools = [...PROVIDERS.map((p) => p.tool), null];
  for (const [index, tool] of tools.entries()) {
    const id = `ffffffff-0000-4000-8000-${String(index).padStart(12, '0')}`;
    const job = {
      id,
      ...(tool ? { tool } : {}),
      domain: 'example.com',
      username: 'seeduser',
      status: 'done',
      startedAt: new Date(now - index * 1000).toISOString(),
      finishedAt: new Date(now - index * 1000 + 500).toISOString(),
      results: [],
      checked: 0,
      error: tool ? null : 'subfinder_failed',
    };
    const dir = path.join(JOBS_DIR, id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'job.json'), JSON.stringify(job, null, 2));
    seeded.push({ id, tool });
  }
  return seeded;
}

function removeJobs(jobs) {
  for (const job of jobs) {
    rmSync(path.join(JOBS_DIR, job.id), { recursive: true, force: true });
  }
}

test('OSINT job lists are isolated per tool (real job files)', async (t) => {
  const seeded = seedJobs();
  t.after(() => removeJobs(seeded));
  const byTool = new Map(seeded.map((job) => [job.tool, job.id]));
  const legacyId = seeded.find((job) => job.tool === null).id;

  for (const { tool, factory } of PROVIDERS) {
    const handler = captureHandler(factory);
    const listed = await callHandler(handler, { url: '/', method: 'GET' });
    assert.equal(listed.status, 200, `${tool} list should be 200`);
    const ids = listed.body.jobs.map((job) => job.id);
    // Own job present, with its tool field intact.
    assert.ok(ids.includes(byTool.get(tool)), `${tool} list misses own job`);
    const own = listed.body.jobs.find((job) => job.id === byTool.get(tool));
    assert.equal(own.tool, tool);
    // No other tool's job, and no legacy unfielded job.
    for (const other of PROVIDERS.map((p) => p.tool).filter(
      (name) => name !== tool,
    )) {
      assert.ok(
        !ids.includes(byTool.get(other)),
        `${tool} list leaks ${other} job ${byTool.get(other)}`,
      );
    }
    assert.ok(
      !ids.includes(legacyId),
      `${tool} list leaks legacy unfielded job ${legacyId}`,
    );
  }
});

test('A job created via one tool POST appears only in that tool list', async (t) => {
  const handlers = new Map(
    PROVIDERS.map(({ tool, factory }) => [tool, captureHandler(factory)]),
  );
  const created = [];
  t.after(async () => {
    for (const job of created) {
      try {
        if (job.pid && childAlive(job.pid)) process.kill(job.pid, 'SIGKILL');
      } catch {}
    }
    // The killed child's close handler writes its final job file; let it
    // land before removing the dir, or it recreates the dir after the rm.
    await new Promise((r) => setTimeout(r, 1000));
    for (const job of created) {
      rmSync(path.join(JOBS_DIR, job.id), { recursive: true, force: true });
    }
  });

  // Sherlock POST starts a real run; the job file is written before the
  // spawn, so the list check runs while the child is still starting. The
  // child is killed in t.after (same pattern as the Subfinder start test).
  const started = await callHandler(handlers.get('sherlock'), {
    url: '/',
    method: 'POST',
    body: JSON.stringify({ username: 'isolationprobeuser' }),
  });
  assert.equal(started.status, 202);
  assert.equal(started.body.job.tool, 'sherlock');
  created.push(started.body.job);

  for (const { tool } of PROVIDERS) {
    const listed = await callHandler(handlers.get(tool), {
      url: '/',
      method: 'GET',
    });
    assert.equal(listed.status, 200, `${tool} list should be 200`);
    const ids = listed.body.jobs.map((job) => job.id);
    if (tool === 'sherlock') {
      assert.ok(
        ids.includes(started.body.job.id),
        'sherlock list misses its own POST-created job',
      );
    } else {
      assert.ok(
        !ids.includes(started.body.job.id),
        `${tool} list leaks the sherlock POST-created job`,
      );
    }
  }
});
