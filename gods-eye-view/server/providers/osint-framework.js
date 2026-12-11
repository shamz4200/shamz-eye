// OSINT Framework index — Shamz Eye layer provider.
// Serves the framework's tool tree (33 top-level categories, ~1400
// tools) from a trimmed copy of its public arf.json data file
// (~/workspace/shamz-eye/osint/arf-trimmed.json, fetched 2026-12-05
// from the framework's own repo). Read-only data, served from disk
// and cached in memory; no code from the framework is executed.
// The framework itself lives at https://osintframework.com/ — the
// panel links out to it.
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TREE_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/arf-trimmed.json',
);

let cached = null;

async function loadTree() {
  if (cached) return cached;
  const raw = await readFile(TREE_PATH, 'utf8');
  const tree = JSON.parse(raw);
  // Pre-serialise once: the tree is a static file (~111 KB), so the body
  // and its ETag never change until the file on disk does.
  const text = JSON.stringify({ source: 'https://osintframework.com/', tree });
  cached = {
    text,
    etag: `W/"osint-framework-${createHash('sha1').update(text).digest('hex')}"`,
  };
  return cached;
}

export function osintFrameworkProxy() {
  async function handler(req, res) {
    const json = (status, value) => {
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(value));
    };
    if (req.method !== 'GET') return json(405, { error: 'method_not_allowed' });
    try {
      const { text, etag } = await loadTree();
      if (req.headers?.['if-none-match'] === etag) {
        res.writeHead(304, {
          ETag: etag,
          'Cache-Control': 'public, max-age=3600',
        });
        return res.end();
      }
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Cache-Control': 'public, max-age=3600',
        ETag: etag,
      });
      return res.end(text);
    } catch {
      return json(503, { error: 'framework_unavailable' });
    }
  }

  return {
    name: 'osint-framework',
    configureServer({ middlewares }) {
      middlewares.use('/api/osint/framework', handler);
    },
    configurePreviewServer({ middlewares }) {
      middlewares.use('/api/osint/framework', handler);
    },
  };
}
