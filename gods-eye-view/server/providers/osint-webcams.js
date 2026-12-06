// Public webcams — Shamz Eye layer provider (The Follower, tool 5).
// Serves the curated list of public EarthCam cameras from
// ~/workspace/shamz-eye/osint/webcams.json. Every URL in that file
// was verified returning HTTP 200 on 2026-12-05. These are cameras
// anyone can watch on their public pages — no face matching, no
// private or unsecured cameras (Insecam-style sources are never used).
//
// Windy regions (added 2026-12-06, CCTV rolling programme step 1):
// GET /api/osint/webcams/windy?region=london|reading proxies the
// Windy Webcams API v3 server-side. The key lives in the server env
// (WINDY_API_KEY) and never leaves the server: it is sent only as
// the x-windy-api-key header to api.windy.com, never in a response,
// error, or log. Free-tier image URLs are tokenised and expire after
// 10 minutes, so the provider never caches a Windy response — every
// request re-calls the API and returns fresh URLs with a fetchedAt
// stamp. Attribution "Webcams provided by windy.com" is required by
// Windy's terms and is rendered by the panel, not the provider.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const LIST_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../osint/webcams.json',
);

// Server-side region table — the only regions the endpoint serves.
// Lat/lon/radius are constants here, never client-controlled, so the
// endpoint cannot be turned into an open proxy (no SSRF).
export const WINDY_REGIONS = Object.freeze({
  london: Object.freeze({ lat: 51.5074, lon: -0.1278, radius: 50 }),
  reading: Object.freeze({ lat: 51.4543, lon: -0.9781, radius: 50 }),
});

const WINDY_API_URL = 'https://api.windy.com/webcams/api/v3/webcams';
const WINDY_LIMIT = 50; // API maximum per page; also the pin/list cap.
const WINDY_TIMEOUT_MS = 15000;

let cached = null;

async function loadList() {
  if (cached) return cached;
  const raw = await readFile(LIST_PATH, 'utf8');
  cached = JSON.parse(raw);
  return cached;
}

const asNumber = (value) =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

const asString = (value) =>
  typeof value === 'string' && value.length > 0 ? value : null;

/**
 * Map one raw Windy v3 webcam entry to the shape the panel consumes.
 * Defensive: the v3 JSON uses camelCase (webcamId, viewCount), but
 * accept snake_case too, and drop anything without a title or a
 * numeric position. Only `active` cameras are kept — the API returns
 * every status unless filtered. Returns null for unusable entries.
 */
export function mapWindyWebcam(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const id = entry.webcamId ?? entry.webcam_id;
  const title = asString(entry.title);
  if ((typeof id !== 'number' && typeof id !== 'string') || !title) return null;
  if (entry.status !== undefined && entry.status !== 'active') return null;
  const location = entry.location ?? {};
  const lat = asNumber(location.latitude ?? location.lat);
  const lon = asNumber(location.longitude ?? location.lon);
  if (lat === null || lon === null) return null;
  const images = entry.images ?? {};
  const current = images.current ?? {};
  const urls = entry.urls ?? {};
  return {
    id: String(id),
    title,
    city: asString(location.city) ?? '',
    country: asString(location.country) ?? '',
    lat,
    lon,
    imageUrl: asString(current.url ?? current.preview) ?? null,
    pageUrl: asString(urls.detail) ?? null,
  };
}

/** Map a raw Windy v3 list payload to { total, cameras }. */
export function mapWindyWebcams(payload) {
  if (!payload || typeof payload !== 'object') return { total: 0, cameras: [] };
  const raw = Array.isArray(payload.webcams) ? payload.webcams : [];
  const cameras = [];
  for (const entry of raw) {
    const cam = mapWindyWebcam(entry);
    if (cam) cameras.push(cam);
    if (cameras.length >= WINDY_LIMIT) break;
  }
  const total = asNumber(payload.total) ?? cameras.length;
  return { total, cameras };
}

async function fetchWindyRegion(regionKey) {
  const key = process.env.WINDY_API_KEY;
  if (!key) return { error: 'windy_unavailable' };
  const region = WINDY_REGIONS[regionKey];
  const url =
    `${WINDY_API_URL}?nearby=${region.lat},${region.lon},${region.radius}` +
    `&limit=${WINDY_LIMIT}&lang=en&include=location,images,urls`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WINDY_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      headers: { 'x-windy-api-key': key },
      signal: controller.signal,
    });
    if (!response.ok) return { error: 'windy_unavailable' };
    const payload = await response.json().catch(() => null);
    if (!payload || typeof payload !== 'object') {
      return { error: 'windy_unavailable' };
    }
    return mapWindyWebcams(payload);
  } catch {
    return { error: 'windy_unavailable' };
  } finally {
    clearTimeout(timer);
  }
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
    // The mount strips the /api/osint/webcams prefix from req.url, so
    // the base path arrives with no parts and /windy arrives as ['windy'].
    const url = new URL(req.url, 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length === 0) {
      try {
        const list = await loadList();
        return json(200, list);
      } catch {
        return json(503, { error: 'webcams_unavailable' });
      }
    }
    if (parts.length === 1 && parts[0] === 'windy') {
      const region = url.searchParams.get('region');
      if (!region || !Object.hasOwn(WINDY_REGIONS, region)) {
        return json(400, { error: 'invalid_region' });
      }
      const result = await fetchWindyRegion(region);
      if (result.error) return json(503, { error: result.error });
      return json(200, {
        region,
        total: result.total,
        shown: result.cameras.length,
        cameras: result.cameras,
        fetchedAt: new Date().toISOString(),
      });
    }
    return json(404, { error: 'not_found' });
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
