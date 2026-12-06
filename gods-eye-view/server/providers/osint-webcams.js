// Public webcams — Shamz Eye layer provider (The Follower, tool 5).
// Serves the curated list of public EarthCam cameras from
// ~/workspace/shamz-eye/osint/webcams.json. Every URL in that file
// was verified returning HTTP 200 on 2026-12-05. These are cameras
// anyone can watch on their public pages — no face matching, no
// private or unsecured cameras (Insecam-style sources are never used).
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LIST_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/webcams.json',
);

let cached = null;

async function loadList() {
  if (cached) return cached;
  const raw = await readFile(LIST_PATH, 'utf8');
  cached = JSON.parse(raw);
  return cached;
}

export function osintWebcamsProxy() {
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
      const list = await loadList();
      return json(200, list);
    } catch {
      return json(503, { error: 'webcams_unavailable' });
    }
  }

  return {
    name: 'osint-webcams',
    configureServer({ middlewares }) {
      middlewares.use('/api/osint/webcams', handler);
    },
    configurePreviewServer({ middlewares }) {
      middlewares.use('/api/osint/webcams', handler);
    },
  };
}
