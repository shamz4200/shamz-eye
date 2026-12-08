import path from 'node:path';
import { promises as fsp } from 'node:fs';
import { gunzipSync } from 'node:zlib';

import { readResponseBytesCapped } from './common/http.js';
import {
  isValidTileCoord as isValidMapboxTile,
  utcDayKey as mapboxUtcDayKey,
  normalizeBudget as normalizeMapboxBudget,
  isOverBudget as isMapboxOverBudget,
} from '../../src/data/tomtomTiles.js';
import { admitSameSiteKeyless } from './common/same-site.js';

/**
 * Mapbox traffic-flow vector-tile proxy with a daily budget governor.
 *
 * Upstream: https://api.mapbox.com/v4/mapbox.mapbox-traffic-v1/{z}/{x}/{y}.vector.pbf
 * (the `mapbox-traffic-v1` congestion tileset; the response is a gzip-compressed
 * Mapbox Vector Tile, layer "traffic"). The access token comes from
 * MAPBOX_ACCESS_TOKEN server-side only — the browser fetches same-origin
 * `/api/mapbox/flow/{z}/{x}/{y}.pbf`. The proxy gunzips upstream gzip before
 * caching/serving, so the client decoder always sees raw PBF.
 *
 * Cache: memory + disk (.gev-cache/mapbox/), TTL 120 s (traffic is fresh
 * data), single-flight per tile, serve-stale-on-failure — the celestrakProxy
 * pattern. Cache hits never count against the budget.
 *
 * Budget governor (mirrors the OpenSky credit-governor philosophy — last-good
 * data beats a dead layer): a persistent counter (.gev-cache/mapbox/budget.json,
 * keyed by UTC date, reset on day change) counts upstream fetch attempts
 * against a soft cap (MAPBOX_DAILY_TILE_BUDGET). Over the cap the proxy
 * serves stale tiles when available, else 429 {error:'budget'}.
 *
 * The default is derived from Mapbox's published free allowance, which is
 * granted MONTHLY, not daily: 25,000 Traffic requests per month on the free
 * plan (verified live 2026-12-07: the congestion tileset returns HTTP 200).
 * 800/day keeps a full 31-day month inside the allowance (24,800) with
 * headroom to spare.
 *
 * Cross-site gate: both routes refuse cross-site browser requests with 403,
 * using the keyless-style gate (`admitSameSiteKeyless`, the gate the terrain,
 * celestrak and CCTV proxies already use). It still enforces `Sec-Fetch-Site`
 * and `Origin`, so a cross-site `<img>` or `fetch` from another page stays
 * refused — but it does NOT refuse reverse-proxy forwarding headers. The
 * strict gate did: on Render every request carries `X-Forwarded-For/Proto/
 * Port` added by the edge in transit, so the app's own same-origin fetches
 * were refused with 403 and the layer could never leave simulation mode,
 * even with a valid key. Every uncached tile is still a billed upstream
 * attempt counted against the persistent daily budget, and that 800/day
 * governor is what bounds abuse from a request the gate admits.
 *
 * GET /api/mapbox/status → {hasKey, dailyCount, budget, date}. Keyless mode:
 * status reports hasKey:false and the tile endpoint 503s {error:'no_key'}
 * without touching upstream — the traffic layer then stays in simulation mode.
 *
 * @returns {import('vite').Plugin}
 */
export function mapboxProxy() {
  const TILE_TTL_MS = 120_000;
  const CACHE_DIR = path.join(process.cwd(), '.gev-cache', 'mapbox');
  const BUDGET_PATH = path.join(CACHE_DIR, 'budget.json');
  // 25,000/month free tier / 31 days = 806. Rounded down for headroom.
  const DEFAULT_DAILY_BUDGET = 800;
  const MEM_MAX_ENTRIES = 256;
  const UPSTREAM_TIMEOUT_MS = 15000;
  /** Flow tiles are well under 1 MB; this bounds a runaway body, not a budget. */
  const MAPBOX_TILE_MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

  /** @type {Map<string, {at:number, buf:Buffer}>} tile key `z/x/y` -> cached tile (kept past TTL for serve-stale). */
  const mem = new Map();
  /** @type {Map<string, Promise<{at:number, buf:Buffer}|null>>} single-flight per tile. */
  const inflight = new Map();

  /** @type {{date:string, count:number}|null} lazily-loaded persistent counter. */
  let budget = null;
  let budgetLoaded = false;

  function dailyBudgetLimit() {
    const raw = Number.parseInt(process.env.MAPBOX_DAILY_TILE_BUDGET || '', 10);
    return Number.isFinite(raw) && raw > 0 ? raw : DEFAULT_DAILY_BUDGET;
  }

  async function loadBudgetOnce() {
    if (budgetLoaded) return;
    budgetLoaded = true;
    try {
      const parsed = JSON.parse(await fsp.readFile(BUDGET_PATH, 'utf8'));
      if (
        parsed &&
        typeof parsed.date === 'string' &&
        Number.isFinite(parsed.count)
      ) {
        budget = parsed;
      }
    } catch {
      /* no budget file yet */
    }
  }

  async function persistBudget() {
    try {
      await fsp.mkdir(CACHE_DIR, { recursive: true });
      await fsp.writeFile(BUDGET_PATH, JSON.stringify(budget), 'utf8');
    } catch (err) {
      console.warn('[mapbox-proxy] budget write failed:', err?.message || err);
    }
  }

  /** Roll the counter to today (UTC) and return it. */
  function currentBudget() {
    budget = normalizeMapboxBudget(budget, mapboxUtcDayKey());
    return budget;
  }

  /** Count one upstream fetch attempt against today's budget (async persist). */
  function recordUpstreamFetch() {
    currentBudget().count += 1;
    void persistBudget();
  }

  const tilePath = (key) =>
    path.join(CACHE_DIR, `flow-${key.replaceAll('/', '-')}.pbf`);

  /** Disk-cache read; tile age comes from the file's mtime. */
  async function readDiskTile(key) {
    try {
      const [stat, buf] = await Promise.all([
        fsp.stat(tilePath(key)),
        fsp.readFile(tilePath(key)),
      ]);
      return { at: stat.mtimeMs, buf };
    } catch {
      return null;
    }
  }

  async function writeDiskTile(key, buf) {
    try {
      await fsp.mkdir(CACHE_DIR, { recursive: true });
      await fsp.writeFile(tilePath(key), buf);
    } catch (err) {
      console.warn(
        `[mapbox-proxy] tile cache write failed for ${key}:`,
        err?.message || err,
      );
    }
  }

  /** LRU-ish memory insert (Map preserves insertion order; evict the oldest). */
  function memSet(key, entry) {
    if (!mem.has(key) && mem.size >= MEM_MAX_ENTRIES) {
      const oldest = mem.keys().next().value;
      mem.delete(oldest);
    }
    mem.set(key, entry);
  }

  async function fetchUpstream(z, x, y) {
    const url =
      'https://api.mapbox.com/v4/mapbox.mapbox-traffic-v1/' +
      `${z}/${x}/${y}.vector.pbf?access_token=${encodeURIComponent(process.env.MAPBOX_ACCESS_TOKEN)}`;
    recordUpstreamFetch(); // attempts count — upstream bills the request either way
    const signal = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bytes = await readResponseBytesCapped(
      res,
      MAPBOX_TILE_MAX_RESPONSE_BYTES,
      signal,
    );
    let buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (buf.length === 0) throw new Error('empty tile body');
    // Mapbox serves the tileset gzip-compressed; node fetch usually
    // decompresses, but gunzip defensively when the magic bytes are present so
    // the client decoder always sees raw PBF.
    if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
      buf = gunzipSync(buf);
      if (buf.length === 0) throw new Error('empty tile body');
    }
    return buf;
  }

  const installMiddleware = (server) => {
    server.middlewares.use('/api/mapbox', async (req, res) => {
      // Gate first: a cross-site <img>/fetch must not reach the budget counter.
      // Keyless-style gate: proxy headers are ignored (Render adds them to
      // every request in transit) while Sec-Fetch-Site + Origin are enforced.
      if (admitSameSiteKeyless(req, res)) return;
      // Sanitized responses only (proxy/security baseline): no upstream
      // error details, and never echo the token or the upstream URL.
      const sendJson = (status, obj, extraHeaders = {}) => {
        if (res.headersSent) return;
        res.writeHead(status, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
          ...extraHeaders,
        });
        res.end(JSON.stringify(obj));
      };
      // x-mapbox-fetched-at is when the proxy fetched the tile (ms since the
      // epoch), so a client handed a STALE-* copy can say how old it is.
      const sendTile = (entry, cacheStatus) => {
        if (res.headersSent) return;
        res.writeHead(200, {
          'Content-Type': 'application/x-protobuf',
          'Cache-Control': 'no-store',
          'x-mapbox-cache': cacheStatus,
          'x-mapbox-fetched-at': String(Math.round(entry.at)),
        });
        res.end(entry.buf);
      };

      try {
        await loadBudgetOnce();
        const urlPath = String(req.url || '').split('?')[0];

        if (urlPath === '/status') {
          const hasKey = Boolean(process.env.MAPBOX_ACCESS_TOKEN);
          const b = currentBudget();
          sendJson(200, {
            hasKey,
            dailyCount: b.count,
            budget: dailyBudgetLimit(),
            date: b.date,
          });
          return;
        }

        const m = urlPath.match(/^\/flow\/(\d+)\/(\d+)\/(\d+)\.pbf$/);
        if (!m) {
          sendJson(404, { error: 'not_found' });
          return;
        }
        const z = Number(m[1]);
        const x = Number(m[2]);
        const y = Number(m[3]);
        if (!isValidMapboxTile(z, x, y)) {
          sendJson(400, { error: 'invalid_tile' });
          return;
        }
        if (!process.env.MAPBOX_ACCESS_TOKEN) {
          sendJson(503, { error: 'no_key' });
          return;
        }

        const key = `${z}/${x}/${y}`;
        const now = Date.now();

        let entry = mem.get(key);
        if (!entry) {
          entry = await readDiskTile(key);
          if (entry) memSet(key, entry);
        }
        // Fresh cache hit — never counts against the budget.
        if (entry && now - entry.at < TILE_TTL_MS) {
          sendTile(entry, 'HIT');
          return;
        }

        // Budget governor: over the soft cap, last-good data beats a dead layer.
        if (isMapboxOverBudget(currentBudget(), dailyBudgetLimit())) {
          if (entry) {
            sendTile(entry, 'STALE-BUDGET');
          } else {
            sendJson(429, { error: 'budget' });
          }
          return;
        }

        // Stale or missing → refresh, single-flight per tile.
        if (!inflight.has(key)) {
          inflight.set(
            key,
            fetchUpstream(z, x, y)
              .then(async (buf) => {
                const fresh = { at: Date.now(), buf };
                memSet(key, fresh);
                await writeDiskTile(key, buf);
                return fresh;
              })
              .catch((err) => {
                console.warn(
                  `[mapbox-proxy] ${key} fetch failed (${err?.message || err}) — serving stale if any`,
                );
                return null;
              })
              .finally(() => inflight.delete(key)),
          );
        }
        const fresh = await inflight.get(key);
        if (fresh) {
          sendTile(fresh, 'MISS');
        } else if (entry) {
          sendTile(entry, 'STALE-ERROR'); // upstream down — stale beats empty
        } else {
          sendJson(502, { error: 'upstream' });
        }
      } catch (err) {
        console.warn('[mapbox-proxy] error:', err?.message || err);
        sendJson(500, { error: 'proxy' });
      }
    });
  };
  return {
    name: 'mapbox-proxy',
    configureServer: installMiddleware,
    configurePreviewServer: installMiddleware,
  };
}
