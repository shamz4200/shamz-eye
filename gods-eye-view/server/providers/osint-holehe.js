// OSINT Email Check (Holehe) — Shamz Eye layer provider.
// Checks whether an email address has an account on ~121 sites by
// probing each site's forgot-password / registration flow.
// Holehe 1.61, installed in the OSINT venv. A full run takes ~17s,
// so this is a synchronous POST with a 90s timeout (unlike Sherlock,
// which needs a job queue). Results are presented as reported by the
// sites: used / not used / rate-limited. The VM's shared egress IP
// gets rate-limited by many sites — that is a network fact, reported
// honestly, not a failure of the check.
// Quirk: holehe's httpx crashes on the VM's NO_PROXY env var (bracketed
// IPv6 entries) — the spawn runs with no_proxy/NO_PROXY/all_proxy/
// ALL_PROXY removed, HTTP(S)_PROXY kept.
// Retry: POST {email, retrySites: [...]} re-runs ONLY those sites via
// osint/holehe-retry.py (Holehe 1.61's CLI has no --only filter) and
// returns the same shape; the layer merges the fresh verdicts.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOLEHE_BIN = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/venv/bin/holehe',
);
// Selective retry: holehe-retry.py imports holehe's own modules and runs
// only the requested sites (Holehe 1.61's CLI has no --only filter).
const HOLEHE_RETRY_PY = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/holehe-retry.py',
);
const HOLEHE_PYTHON = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/venv/bin/python',
);
const RETRY_TIMEOUT_MS = 90000;
const SITE_RE = /^[a-z0-9.-]+\.[a-z]{2,}$/i;
const MAX_RETRY_SITES = 121;
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/;
// Site names are single domain-like tokens; the legend line
// "[+] Email used, [-] Email not used, [x] Rate limit" has spaces and
// must not match.
const LINE_RE = /^\[([+\-x])\]\s+(\S+)\s*$/;
const CHECKED_RE = /(\d+)\s+websites checked in/;

function cleanEnv() {
  const env = { ...process.env };
  delete env.no_proxy;
  delete env.NO_PROXY;
  delete env.all_proxy;
  delete env.ALL_PROXY;
  return env;
}

/** Parse Holehe's `[+]/[-]/[x]` lines (full run and retry print the same). */
export function parseHoleheOutput(stdout) {
  const used = [];
  const notUsed = [];
  const rateLimited = [];
  // Holehe lists diigo.com twice — dedupe, keeping first order.
  const seen = new Set();
  const pushUnique = (list, site) => {
    const key = `${list === used ? '+' : list === notUsed ? '-' : 'x'}:${site}`;
    if (!seen.has(key)) {
      seen.add(key);
      list.push(site);
    }
  };
  let checked = 0;
  for (const line of stdout.split('\n')) {
    const match = LINE_RE.exec(line.trim());
    if (match) {
      if (match[1] === '+') pushUnique(used, match[2]);
      else if (match[1] === '-') pushUnique(notUsed, match[2]);
      else pushUnique(rateLimited, match[2]);
      continue;
    }
    const countMatch = CHECKED_RE.exec(line);
    if (countMatch) checked = Number(countMatch[1]);
  }
  return { checked, used, notUsed, rateLimited };
}

/** Run a Holehe command and resolve with its parsed output or an error. */
function runHolehe(args, bin, timeoutMs) {
  return new Promise((resolve) => {
    const child = spawn(bin, args, {
      env: cleanEnv(),
      timeout: timeoutMs,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', () => {
      resolve({ error: 'holehe_unavailable' });
    });
    child.on('close', (code) => {
      if (code !== 0) {
        return resolve({
          error: 'holehe_failed',
          detail: stderr.slice(-200),
        });
      }
      resolve(parseHoleheOutput(stdout));
    });
  });
}

export function osintHoleheProxy() {
  async function handler(req, res) {
    const json = (status, value) => {
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(value));
    };
    if (req.method !== 'POST') return json(405, { error: 'method_not_allowed' });
    const chunks = [];
    let size = 0;
    try {
      for await (const chunk of req) {
        size += chunk.length;
        // Email + up to 121 retry site names fits in 8KB; anything
        // bigger is not a Holehe request.
        if (size > 8192) return json(413, { error: 'payload_too_large' });
        chunks.push(chunk);
      }
      let payload;
      try {
        payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        return json(400, { error: 'invalid_json' });
      }
      const email =
        typeof payload?.email === 'string' ? payload.email.trim() : '';
      if (!EMAIL_RE.test(email)) {
        return json(400, { error: 'invalid_email' });
      }
      // Retry: re-run ONLY the given rate-limited sites and merge the
      // fresh verdicts into the previous result on the client.
      if (payload?.retrySites !== undefined) {
        const sites = payload.retrySites;
        if (
          !Array.isArray(sites) ||
          sites.length === 0 ||
          sites.length > MAX_RETRY_SITES ||
          sites.some((site) => typeof site !== 'string' || !SITE_RE.test(site))
        ) {
          return json(400, { error: 'invalid_retry_sites' });
        }
        const started = Date.now();
        const result = await runHolehe(
          [HOLEHE_RETRY_PY, email, '--sites', sites.join(',')],
          HOLEHE_PYTHON,
          RETRY_TIMEOUT_MS,
        );
        if (result.error) return json(503, result);
        return json(200, {
          email,
          ...result,
          durationMs: Date.now() - started,
        });
      }
      const started = Date.now();
      const result = await runHolehe(
        [email, '--no-color'],
        HOLEHE_BIN,
        90000,
      );
      if (result.error) return json(503, result);
      return json(200, {
        email,
        ...result,
        durationMs: Date.now() - started,
      });
    } catch (error) {
      return json(503, { error: 'holehe_unavailable' });
    }
  }

  return {
    name: 'osint-holehe',
    configureServer({ middlewares }) {
      middlewares.use('/api/osint/holehe', handler);
    },
    configurePreviewServer({ middlewares }) {
      middlewares.use('/api/osint/holehe', handler);
    },
  };
}
