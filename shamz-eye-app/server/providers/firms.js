import path from 'node:path';
import { promises as fsp } from 'node:fs';

import {
  FIRMS_WINDOW_MS,
  FIRMS_WINDOWS,
  acquisitionMsUtc,
  filterTrailing24h,
  parseFirmsCsv,
} from '../../src/data/firmsCsv.js';
import { readResponseTextCapped } from './common/http.js';

/**
 * NASA FIRMS live active-fire proxy with a memory + disk cache.
 * Upstream: https://firms.modaps.eosdis.nasa.gov/api/area/csv/{KEY}/{SOURCE}/world/{days}
 *
 * Merges three VIIRS NRT sources (NOAA-20, NOAA-21, Suomi-NPP — independent
 * satellites, no cross-source dedup) plus MODIS_NRT (combined Terra+Aqua,
 * ~1 km, numeric 0-100 confidence), fetched sequentially (quota courtesy)
 * with `days=2` for the 24 h window (`days=1` means "current UTC day", nearly
 * empty just after 00:00Z) and `days=5` for the 7-day window, then clamps to
 * the trailing window via src/data/firmsCsv.js. `days=5` is the FIRMS area
 * API's hard cap — `days=7` is rejected with HTTP 400 "Invalid day range.
 * Expects [1..5]." (verified live 2026-12-09) — so the 7-day view is built
 * by UNIONING each fresh 5-day pull with the previous 7-day cache (deduped,
 * clamped to the trailing 7 days): coverage starts at 5 days on first load
 * and reaches a true 7 days once the cache has lived ~2 days. The payload
 * reports the actual span as `coverageDays`, so the 7D chip never claims
 * 7 days it does not have. FIRMS quota is 5,000
 * transactions / 10 min per MAP_KEY, so the cache is the point: TTL 30 min,
 * single-flight refresh, serve-stale-on-failure, and a fresh-enough disk
 * cache (.gev-cache/firms.json, firms-7d.json) prevents ANY upstream fetch
 * across dev-server restarts. Pattern mirrors celestrakProxy.
 *
 * Routes:
 *   GET /api/firms?window=24h|7d → {window, fetchedAt, stale, ttlMs, sources, count, fires, coverageDays}
 *   GET /api/firms/status?window=24h|7d → {window, hasKey, lastFetch, count, stale, ttlMs, transactions}
 *
 * Keyless (no FIRMS_MAP_KEY): /api/firms → 503 {error:'no_key'}; status →
 * {hasKey:false}. An unknown window → 400 {error:'invalid_window'}.
 * Upstream is never touched without a key.
 *
 * @returns {import('vite').Plugin}
 */
export function firmsProxy() {
  const TTL_MS = 30 * 60_000;
  const STATUS_TTL_MS = 5 * 60_000;
  const SOURCES = [
    'VIIRS_NOAA20_NRT',
    'VIIRS_NOAA21_NRT',
    'VIIRS_SNPP_NRT',
    'MODIS_NRT',
  ];
  /**
   * Per-source body cap. A VIIRS world/2 pull is ~130k rows x ~100 B, about
   * 13 MB per satellite in heavy fire season (MODIS runs smaller), so this is a
   * bound, not a budget.
   */
  const FIRMS_MAX_RESPONSE_BYTES = 64 * 1024 * 1024;
  const CACHE_DIR = path.join(process.cwd(), '.gev-cache');
  /** Disk cache per window: the 7-day pull is ~2.5x the 24 h pull (days=5
   * vs days=2) and must never overwrite it (or be served as 24 h data
   * after a restart). */
  const cachePath = (window) =>
    path.join(CACHE_DIR, window === '7d' ? 'firms-7d.json' : 'firms.json');

  /** @type {Map<string, ?{at: number, sources: Array<object>, fires: Array<object>}>} */
  const memByWindow = new Map();
  const diskCheckedByWindow = new Set();
  /** @type {Map<string, ?Promise<?{at: number, sources: Array<object>, fires: Array<object>}>>} single-flight refresh, per window */
  const inflightByWindow = new Map();
  /** @type {?{at: number, transactions: ?{used: number, limit: number}}} mapkey_status cache */
  let statusCache = null;
  /** @type {?Promise<?{used: number, limit: number}>} */
  let statusInflight = null;

  const mapKey = () => String(process.env.FIRMS_MAP_KEY || '').trim();

  async function readDiskOnce(window) {
    if (diskCheckedByWindow.has(window)) return;
    diskCheckedByWindow.add(window);
    try {
      const parsed = JSON.parse(
        await fsp.readFile(cachePath(window), 'utf8'),
      );
      if (
        Number.isFinite(parsed?.at) &&
        Array.isArray(parsed?.sources) &&
        Array.isArray(parsed?.fires)
      ) {
        memByWindow.set(window, parsed);
      }
    } catch {
      /* no disk cache yet */
    }
  }

  async function writeDisk(entry, window) {
    try {
      await fsp.mkdir(CACHE_DIR, { recursive: true });
      await fsp.writeFile(
        cachePath(window),
        JSON.stringify(entry),
        'utf8',
      );
    } catch (err) {
      console.warn('[firms-proxy] cache write failed:', err?.message || err);
    }
  }

  /**
   * Fetch + parse one FIRMS source. Throws on HTTP error or a non-CSV body
   * (FIRMS reports errors as HTML/plain text, never CSV). Never log the URL —
   * it embeds the MAP_KEY.
   */
  async function fetchSource(key, source, days) {
    const url = `https://firms.modaps.eosdis.nasa.gov/api/area/csv/${encodeURIComponent(key)}/${source}/world/${days}`;
    const signal = AbortSignal.timeout(60_000);
    const res = await fetch(url, { signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const records = parseFirmsCsv(
      await readResponseTextCapped(res, FIRMS_MAX_RESPONSE_BYTES, signal),
    );
    if (records === null) throw new Error('non-CSV upstream response');
    return records;
  }

  /**
   * Refresh all sources sequentially (quota courtesy — never in parallel).
   * Partial success (≥1 source ok) still produces a cacheable entry with the
   * failed sources marked ok:false; total failure throws so the caller can
   * serve stale. `window` selects the upstream day range (`days=2` for 24 h,
   * `days=5` for 7d — the FIRMS area API rejects days > 5) and the trailing
   * clamp; the caller keeps the windows' caches apart, so a 7-day refresh
   * never pollutes the 24 h entry. For 7d, `previous` is the current 7-day
   * cache entry (or null): the fresh 5-day pull is unioned with it (deduped
   * by detection key, clamped to the trailing 7 days) so coverage grows to
   * a true 7 days once the cache has lived ~2 days. `sources[].count` is
   * the fresh-pull count per source, NOT the union total.
   */
  async function refreshUpstream(key, window = '24h', previous = null) {
    const now = Date.now();
    const days = window === '7d' ? 5 : 2;
    const windowMs = FIRMS_WINDOW_MS[window] ?? FIRMS_WINDOW_MS['24h'];
    const sources = [];
    const fires = [];
    for (const source of SOURCES) {
      try {
        const records = filterTrailing24h(
          await fetchSource(key, source, days),
          now,
          windowMs,
        );
        // NOT fires.push(...records): spread passes each record as an argument,
        // and a world/2 VIIRS pull exceeds V8's argument limit (~125k) at
        // ~131k records — RangeError, and the whole source is silently dropped.
        for (const record of records) fires.push(record);
        sources.push({ source, count: records.length, ok: true });
      } catch (err) {
        console.warn(
          `[firms-proxy] ${source} fetch failed:`,
          err?.message || err,
        );
        sources.push({ source, count: 0, ok: false });
      }
    }
    if (!sources.some((s) => s.ok)) throw new Error('all FIRMS sources failed');
    if (window === '7d' && previous?.fires?.length) {
      const keyOf = (r) =>
        `${r.lat}|${r.lon}|${r.acqDate}|${r.acqTime}|${r.satellite}`;
      const seen = new Set(fires.map(keyOf));
      for (const record of previous.fires) {
        const key = keyOf(record);
        if (!seen.has(key)) {
          seen.add(key);
          fires.push(record);
        }
      }
      // The previous cache may hold detections older than the trailing
      // window by now — clamp the union, never serve past-window fires.
      return {
        at: now,
        sources,
        fires: filterTrailing24h(fires, now, windowMs),
      };
    }
    return { at: now, sources, fires };
  }

  /**
   * Cache entry → response payload. Fires are RE-filtered to the trailing
   * window at serve time so a stale cache never serves detections older than
   * the window the client asked for. `coverageDays` is the actual span the
   * served fires cover (oldest detection → now, 1 decimal): the 7-day view
   * starts at 5.0 on first load (FIRMS caps days at 5) and grows to 7.0 as
   * the cache accumulates — the chip asks for 7 days, the payload says
   * what it actually has.
   */
  function buildPayload(entry, stale, window = '24h') {
    const windowMs = FIRMS_WINDOW_MS[window] ?? FIRMS_WINDOW_MS['24h'];
    const fires = filterTrailing24h(entry.fires, Date.now(), windowMs);
    let coverageDays = 0;
    if (fires.length) {
      let oldestMs = Infinity;
      for (const fire of fires) {
        const ms = acquisitionMsUtc(fire.acqDate, fire.acqTime);
        if (Number.isFinite(ms) && ms < oldestMs) oldestMs = ms;
      }
      if (Number.isFinite(oldestMs)) {
        coverageDays =
          Math.round(((Date.now() - oldestMs) / 86_400_000) * 10) / 10;
      }
    }
    return {
      window,
      fetchedAt: entry.at,
      stale,
      ttlMs: TTL_MS,
      sources: entry.sources,
      count: fires.length,
      coverageDays,
      fires,
    };
  }

  /** mapkey_status transactions, cached 5 min, best-effort (null on failure). */
  function getTransactions(key) {
    const now = Date.now();
    if (statusCache && now - statusCache.at < STATUS_TTL_MS) {
      return Promise.resolve(statusCache.transactions);
    }
    if (!statusInflight) {
      statusInflight = (async () => {
        try {
          const url = `https://firms.modaps.eosdis.nasa.gov/mapserver/mapkey_status/?MAP_KEY=${encodeURIComponent(key)}`;
          const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const body = await res.json();
          const used = Number(body?.current_transactions);
          const limit = Number(body?.transaction_limit);
          return Number.isFinite(used) && Number.isFinite(limit)
            ? { used, limit }
            : null;
        } catch (err) {
          console.warn(
            '[firms-proxy] mapkey status failed:',
            err?.message || err,
          );
          return null;
        }
      })()
        .then((transactions) => {
          statusCache = { at: Date.now(), transactions };
          return transactions;
        })
        .finally(() => {
          statusInflight = null;
        });
    }
    return statusInflight;
  }

  const installMiddleware = (server) => {
    server.middlewares.use('/api/firms', async (req, res) => {
      const sendJson = (status, obj) => {
        if (res.headersSent) return;
        res.writeHead(status, {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
        });
        res.end(JSON.stringify(obj));
      };
      try {
        const subPath = String(req.url || '').split('?')[0];
        const query = new URLSearchParams(
          String(req.url || '').split('?')[1] ?? '',
        );
        const window = query.get('window') ?? '24h';
        if (!FIRMS_WINDOWS.includes(window)) {
          sendJson(400, { error: 'invalid_window' });
          return;
        }
        const key = mapKey();
        await readDiskOnce(window);
        const mem = memByWindow.get(window) ?? null;

        if (subPath === '/status') {
          if (!key) {
            sendJson(200, {
              window,
              hasKey: false,
              lastFetch: null,
              count: null,
              stale: false,
              ttlMs: TTL_MS,
              transactions: null,
            });
            return;
          }
          const transactions = await getTransactions(key);
          sendJson(200, {
            window,
            hasKey: true,
            lastFetch: mem ? mem.at : null,
            count: mem ? mem.fires.length : null,
            stale: mem ? Date.now() - mem.at >= TTL_MS : false,
            ttlMs: TTL_MS,
            transactions,
          });
          return;
        }

        if (!key) {
          sendJson(503, { error: 'no_key' });
          return;
        }

        const entry = mem;
        if (entry && Date.now() - entry.at < TTL_MS) {
          sendJson(200, buildPayload(entry, false, window));
          return;
        }
        // Stale or missing → refresh, single-flight per window (concurrent
        // requests share one upstream pass). Capture the promise locally
        // BEFORE awaiting: the .finally() nulls the entry the moment it settles.
        let inflight = inflightByWindow.get(window) ?? null;
        if (!inflight) {
          inflight = refreshUpstream(key, window, entry)
            .then(async (fresh) => {
              memByWindow.set(window, fresh);
              await writeDisk(fresh, window);
              return fresh;
            })
            .catch((err) => {
              console.warn(
                `[firms-proxy] refresh failed (${err?.message || err}) — serving cache if any`,
              );
              return null;
            })
            .finally(() => {
              inflightByWindow.delete(window);
            });
          inflightByWindow.set(window, inflight);
        }
        const pending = inflight;
        const fresh = await pending;
        if (fresh) {
          sendJson(200, buildPayload(fresh, false, window));
        } else if (entry) {
          sendJson(200, buildPayload(entry, true, window)); // upstream down — stale beats empty
        } else {
          sendJson(502, {
            error: 'firms fetch failed and no cache available',
          });
        }
      } catch (err) {
        console.warn('[firms-proxy] error:', err?.message || err);
        sendJson(500, { error: 'firms proxy error' });
      }
    });
  };
  return {
    name: 'firms-proxy',
    configureServer: installMiddleware,
    configurePreviewServer: installMiddleware,
  };
}
