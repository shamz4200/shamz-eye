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
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOLEHE_BIN = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/venv/bin/holehe',
);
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
        if (size > 1024) return json(413, { error: 'payload_too_large' });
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
      const started = Date.now();
      const result = await new Promise((resolve) => {
        const child = spawn(HOLEHE_BIN, [email, '--no-color'], {
          env: cleanEnv(),
          timeout: 90000,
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
          resolve({
            email,
            checked,
            used,
            notUsed,
            rateLimited,
            durationMs: Date.now() - started,
          });
        });
      });
      if (result.error) return json(503, result);
      return json(200, result);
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
