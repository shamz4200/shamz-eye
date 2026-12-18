import {
  AISSTREAM_CACHE_MAX,
  AISSTREAM_STALE_MS,
  ingestOpenWatersCollection,
  readAisTrack,
  aisStreamRows,
  newestAisPositionAt,
} from './ais-store.js';
import { clampInt } from '../common/query.js';

// ---------------------------------------------------------------------------
// Open Waters AIS live vessel cache state
// ---------------------------------------------------------------------------
//
// AISStream shuts down 31 Dec 2026 and has stopped issuing API keys, so the
// feed is repointed at Open Waters AIS (openwaters.io): keyless REST polling,
// no socket, no credential. The /api/vessels JSON contract is unchanged —
// same shape, same track route — only `source` changes and the missing-key
// 503 is gone.
//
// A worldwide bbox truncates (the verified sample bbox returned 1,119
// features with `truncated: true`), so polling is viewport-scoped: a request
// that names a view polls that bbox (short server-side cache keyed by bbox);
// a wide view with no bbox falls back to a small set of regional bboxes
// polled on a timer. Bbox input is four validated numbers only — never a
// user-controlled URL, so there is no SSRF surface.
export const OPENWATERS_SOURCE = 'Open Waters AIS';
const OPENWATERS_URL = 'https://ais.openwaters.io/v1/vessels';
// 20 s, not 10 s: a 1-tile poll measured 9.75 s from Render (2026-12-08),
// against 1.2-1.8 s from this VM — 10 s is marginal there and trips
// spurious 'down' flaps on the regional sweep. The layer's client timeout
// is 30 s and viewport tiles poll in parallel, so a cold viewport still
// answers inside it.
const OPENWATERS_FETCH_TIMEOUT_MS = 20_000;
/** Freshness window: a poll older than this reads stale. */
const OPENWATERS_STALE_MS = 120_000;
/** Per-bbox upstream cache: repeated viewport requests stay far under 120/min. */
const OPENWATERS_BBOX_CACHE_TTL_MS = 45_000;
/** Timer cadence for the default regional poll set. */
const OPENWATERS_REGION_POLL_MS = 60_000;
/** Backoff ladder after a failed poll: 30s → 5min, then hold at 5min. */
const OPENWATERS_BACKOFF_MS = Object.freeze([
  30_000, 60_000, 120_000, 300_000,
]);
/**
 * Default regional bboxes `[minLat, minLon, maxLat, maxLon]` polled on a
 * timer for wide views. Kept small and high-traffic: a worldwide bbox would
 * truncate and be useless. Every box is at most 100 sq° — Open Waters
 * answers a larger bbox with HTTP 400 (verified live 2026-12-08: 10x10°
 * passes, 10x11° fails), so the US East Coast is split in two.
 */
const OPENWATERS_DEFAULT_BBOXES = Object.freeze([
  [49.5, -5.0, 51.5, 2.5], // English Channel
  [51.5, 1.0, 56.0, 8.0], // North Sea
  [36.0, -1.0, 43.5, 8.0], // Western Mediterranean
  [32.0, -81.0, 37.0, -70.0], // US East Coast, south
  [37.0, -81.0, 42.0, -70.0], // US East Coast, north
  [1.0, 103.5, 1.6, 104.5], // Singapore Strait
  [24.0, 51.0, 30.0, 57.0], // Persian Gulf
]);
/** Largest bbox area Open Waters accepts, in square degrees (verified live). */
const OPENWATERS_MAX_BBOX_AREA_SQ_DEG = 100;
/** Largest area the request path will tile (4 tiles of 100 sq°); above it, 400. */
const OPENWATERS_MAX_TILED_AREA_SQ_DEG =
  OPENWATERS_MAX_BBOX_AREA_SQ_DEG * 4;

/** Poll health: last success/failure, consecutive failures, backoff target. */
let _pollState = {
  lastSuccessAt: null,
  lastFailureAt: null,
  failureCount: 0,
  lastError: null,
  nextAttemptAt: null,
};
/** @type {Map<string,{at:number,count:number}>} bbox key -> last poll */
let _bboxCache = new Map();
/** @type {Map<string,Promise>} bbox key -> in-flight poll, shared by concurrent requests */
let _inflightPolls = new Map();
/** @type {number|null} */
let _regionPollTimer = null;
/** True while a regional sweep is running, so timer ticks never overlap it. */
let _regionPollRunning = false;

/**
 * Vite plugin: Open Waters AIS live vessel cache.
 *
 * Open Waters AIS has no browser CORS story the layer can rely on, so the
 * Vite server polls its keyless REST endpoint and exposes a same-origin JSON
 * snapshot to the Cesium layer.
 */
export function aisLiveProxy() {
  function install(middlewares) {
    middlewares.use('/api/vessels', async (req, res) => {
      try {
        res.setHeader('X-Feed-Source', OPENWATERS_SOURCE);
        const incoming = new URL(req.url || '', 'http://localhost');

        // Track sub-route MUST be handled before the rows snapshot — this
        // mount prefix-matches every subpath, so without this branch
        // /api/vessels/track would be silently answered with vessel rows.
        if (
          incoming.pathname === '/track' ||
          incoming.pathname.startsWith('/track/')
        ) {
          const mmsi = String(incoming.searchParams.get('mmsi') || '').trim();
          res.statusCode = /^\d{5,10}$/.test(mmsi) ? 200 : 400;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          if (res.statusCode !== 200) {
            res.end(
              JSON.stringify({
                error: 'mmsi query param required',
                samples: [],
              }),
            );
            return;
          }
          res.end(
            JSON.stringify({
              mmsi,
              samples: readAisTrack(mmsi),
              source: 'Open Waters AIS (accumulated since server start)',
              retainedSec: Math.floor(AISSTREAM_STALE_MS / 1000),
            }),
          );
          return;
        }

        // Resolve the viewport bbox: an explicit `bbox` param wins, else
        // derive one from the layer's lat/lon/radius_km area. A malformed
        // bbox is a 400 with no upstream fetch.
        let bbox = null;
        const bboxParam = incoming.searchParams.get('bbox');
        if (bboxParam !== null) {
          bbox = parseOpenWatersBbox(bboxParam);
          if (!bbox) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.end(
              JSON.stringify({
                error:
                  'invalid bbox: expected minLat,minLon,maxLat,maxLon with lat -90..90, lon -180..180, min < max',
                rows: [],
              }),
            );
            return;
          }
        } else {
          bbox = bboxFromArea(
            Number(incoming.searchParams.get('lat')),
            Number(incoming.searchParams.get('lon')),
            Number(incoming.searchParams.get('radius_km')),
          );
        }

        if (bbox) {
          // Poll the requested viewport unless a failed poll is backing off;
          // either way the store's rows answer the request, never an exception.
          // Oversized viewports are tiled to the upstream's 100 sq° limit;
          // a bbox too large to tile is rejected without fetching.
          const tiles = splitOpenWatersBbox(bbox);
          if (!tiles) {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.end(
              JSON.stringify({
                error:
                  'invalid bbox: area over 400 sq° — narrow the view or split the bbox',
                rows: [],
              }),
            );
            return;
          }
          // Poll the viewport's tiles IN PARALLEL: a zoomed view tiles into
          // two sequential upstream fetches (~6.5 s cold with a fast
          // upstream, up to 20 s at the per-tile timeout), which the layer's
          // old 10 s fetch timeout could never outwait. In parallel a cold
          // viewport costs the slowest single tile, not the sum. A failed
          // tile still records backoff and the store's rows answer the
          // request; the other tiles' in-flight fetches keep running and
          // ingest in the background.
          if (!isBackingOff()) {
            try {
              await Promise.all(tiles.map((tile) => pollOpenWaters(tile)));
            } catch (error) {
              console.warn(
                '[Open Waters AIS] poll failed, serving cached rows',
                error?.message || '',
              );
            }
          }
        } else {
          // Wide view: seed the regional poller (it runs on its own timer).
          ensureRegionPoller();
        }

        const maxRows = clampInt(
          incoming.searchParams.get('maxRows'),
          1,
          AISSTREAM_CACHE_MAX,
          AISSTREAM_CACHE_MAX,
        );
        let rows = aisStreamRows(AISSTREAM_CACHE_MAX);
        if (bbox) {
          rows = rows.filter(
            (row) =>
              row.lat >= bbox[0] &&
              row.lat <= bbox[2] &&
              row.lon >= bbox[1] &&
              row.lon <= bbox[3],
          );
        }
        rows = rows.slice(0, maxRows);

        const feed = openWatersStatusSnapshot();

        // Keyless feed: no credential exists to be missing, so this is
        // always 200 with whatever the store holds.
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(
          JSON.stringify({
            rows,
            source: OPENWATERS_SOURCE,
            status: feed.status,
            error: feed.error,
            refreshing: feed.status !== 'live',
            newestPositionAt: newestAisPositionAt(rows),
            lastMessageAt: feed.lastMessageAt,
            // Honest-failure metadata: how long the feed has been quiet, which
            // recovery attempt we are on, and when the next one lands.
            silentForMs: feed.silentForMs,
            reconnectAttempt: feed.reconnectAttempt,
            nextAttemptAt: feed.nextAttemptAt,
            staleAfterMs: feed.staleAfterMs,
            watchdog: feed.watchdog,
          }),
        );
      } catch (error) {
        res.statusCode = 502;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(
          JSON.stringify({
            error: error?.message || 'Open Waters AIS error',
            rows: [],
          }),
        );
      }
    });
  }

  return {
    name: 'ais-live-proxy',
    configureServer(server) {
      install(server.middlewares);
      ensureRegionPoller();
      // Vite restarts the server in-process on a config change while this
      // module's state survives; without teardown each reload stacks another
      // interval.
      server.httpServer?.on('close', disposeOpenWaters);
    },
    configurePreviewServer(server) {
      install(server.middlewares);
      ensureRegionPoller();
      server.httpServer?.on('close', disposeOpenWaters);
    },
    // Middleware-mode backstop: there is no httpServer to hang 'close' on.
    closeBundle() {
      disposeOpenWaters();
    },
  };
}

/**
 * Validate a `bbox` query value: four numbers, lat -90..90, lon -180..180,
 * min < max. Anything else is rejected before any fetch happens.
 * @param {string} value Raw `bbox` query param.
 * @returns {Array<number>|null} `[minLat, minLon, maxLat, maxLon]` or null.
 */
export function parseOpenWatersBbox(value) {
  if (typeof value !== 'string') return null;
  const parts = value.split(',').map((part) => part.trim());
  if (parts.length !== 4) return null;
  const numbers = parts.map(Number);
  if (numbers.some((number) => !Number.isFinite(number))) return null;
  const [minLat, minLon, maxLat, maxLon] = numbers;
  if (minLat < -90 || maxLat > 90 || minLon < -180 || maxLon > 180)
    return null;
  if (!(minLat < maxLat) || !(minLon < maxLon)) return null;
  return numbers;
}

/**
 * Derive a viewport bbox from the layer's `lat`/`lon`/`radius_km` area.
 * @returns {Array<number>|null} `[minLat, minLon, maxLat, maxLon]` or null
 * when the area is absent, non-finite, or degenerate.
 */
export function bboxFromArea(lat, lon, radiusKm) {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    !Number.isFinite(radiusKm) ||
    radiusKm <= 0
  )
    return null;
  const dLat = radiusKm / 111.32;
  const dLon =
    radiusKm /
    (111.32 * Math.max(Math.cos((lat * Math.PI) / 180), 0.01));
  const bbox = [
    Math.max(-90, lat - dLat),
    Math.max(-180, lon - dLon),
    Math.min(90, lat + dLat),
    Math.min(180, lon + dLon),
  ];
  if (!(bbox[0] < bbox[2]) || !(bbox[1] < bbox[3])) return null;
  return bbox;
}

/**
 * Split a bbox into tiles no larger than the upstream's 100 sq° limit, by
 * halving the longer axis until every tile fits. A viewport bbox from the
 * layer's 450 km radius can reach ~130 sq° at high latitude, so one split
 * is the common case. Returns null when the bbox is too large to tile
 * (over 400 sq°) — the caller rejects it without fetching.
 * @param {Array<number>} bbox `[minLat, minLon, maxLat, maxLon]`.
 * @returns {Array<Array<number>>|null}
 */
export function splitOpenWatersBbox(bbox) {
  const area = (bbox[2] - bbox[0]) * (bbox[3] - bbox[1]);
  if (area <= OPENWATERS_MAX_BBOX_AREA_SQ_DEG) return [bbox];
  if (area > OPENWATERS_MAX_TILED_AREA_SQ_DEG) return null;
  const latSpan = bbox[2] - bbox[0];
  const lonSpan = bbox[3] - bbox[1];
  if (latSpan >= lonSpan) {
    const mid = (bbox[0] + bbox[2]) / 2;
    return [
      ...splitOpenWatersBbox([bbox[0], bbox[1], mid, bbox[3]]),
      ...splitOpenWatersBbox([mid, bbox[1], bbox[2], bbox[3]]),
    ];
  }
  const mid = (bbox[1] + bbox[3]) / 2;
  return [
    ...splitOpenWatersBbox([bbox[0], bbox[1], bbox[2], mid]),
    ...splitOpenWatersBbox([bbox[0], mid, bbox[2], bbox[3]]),
  ];
}

/** True while a failed poll's backoff window is still running. */
function isBackingOff() {
  const snapshot = openWatersStatusSnapshot();
  return (
    snapshot.status === 'down' &&
    Number.isFinite(snapshot.nextAttemptAt) &&
    Date.now() < snapshot.nextAttemptAt
  );
}

/**
 * Poll Open Waters for one bbox and merge the features into the store.
 * Repeated calls inside the cache TTL serve the cache (fetch count 1);
 * concurrent calls share one in-flight request. A failed poll records
 * backoff state and rethrows — callers serve the store's rows instead.
 * @param {Array<number>} bbox `[minLat, minLon, maxLat, maxLon]`.
 * @param {Object} [options]
 * @param {Function} [options.fetchImpl] Fetch override (tests inject a stub).
 * @returns {Promise<{cached:boolean,count:number}>}
 */
export async function pollOpenWaters(bbox, { fetchImpl = globalThis.fetch } = {}) {
  const key = bbox.map((number) => Number(number).toFixed(4)).join(',');
  const cached = _bboxCache.get(key);
  if (cached && Date.now() - cached.at < OPENWATERS_BBOX_CACHE_TTL_MS)
    return { cached: true, count: cached.count };
  const inFlight = _inflightPolls.get(key);
  if (inFlight) return inFlight;

  const job = (async () => {
    try {
      const url = `${OPENWATERS_URL}?bbox=${bbox.map((number) => Number(number).toFixed(4)).join(',')}`;
      const response = await fetchImpl(url, {
        signal: AbortSignal.timeout(OPENWATERS_FETCH_TIMEOUT_MS),
        // No keep-alive reuse: a long-running dev server's pooled upstream
        // connection went stale and every vessels poll then timed out for
        // 35+ minutes while fresh processes fetched fine (2026-12-08);
        // a fresh connection per poll costs one handshake and removes the
        // whole stale-pool failure class. Verified undici honours the
        // header (echo-server test, same day).
        headers: { connection: 'close' },
      });
      if (!response.ok)
        throw new Error(
          `Open Waters AIS request failed (HTTP ${response.status})`,
        );
      const data = await response.json();
      const count = ingestOpenWatersCollection(data);
      _pollState.lastSuccessAt = Date.now();
      _pollState.failureCount = 0;
      _pollState.lastError = null;
      _pollState.nextAttemptAt = null;
      _bboxCache.set(key, { at: Date.now(), count });
      return { cached: false, count };
    } catch (error) {
      _pollState.lastFailureAt = Date.now();
      _pollState.failureCount += 1;
      _pollState.lastError = error?.message || 'Open Waters AIS poll failed';
      const ladder =
        OPENWATERS_BACKOFF_MS[
          Math.min(
            _pollState.failureCount - 1,
            OPENWATERS_BACKOFF_MS.length - 1,
          )
        ];
      _pollState.nextAttemptAt = Date.now() + ladder;
      throw error;
    } finally {
      _inflightPolls.delete(key);
    }
  })();
  _inflightPolls.set(key, job);
  return job;
}

/** Status metadata for /api/vessels, safe to call before the first poll. */
function openWatersStatusSnapshot() {
  const now = Date.now();
  const { lastSuccessAt, lastFailureAt, failureCount, lastError, nextAttemptAt } =
    _pollState;
  let status = 'connecting';
  let error = null;
  if (lastFailureAt && (!lastSuccessAt || lastFailureAt > lastSuccessAt)) {
    status = 'down';
    error = lastError || 'Open Waters AIS poll failed';
  } else if (lastSuccessAt) {
    status = now - lastSuccessAt > OPENWATERS_STALE_MS ? 'stale' : 'live';
    if (status === 'stale')
      error = `Open Waters AIS delivered no data for ${Math.round((now - lastSuccessAt) / 1000)}s`;
  }
  return {
    status,
    error,
    lastMessageAt: lastSuccessAt ? new Date(lastSuccessAt).toISOString() : null,
    silentForMs: lastSuccessAt ? now - lastSuccessAt : null,
    reconnectAttempt: failureCount,
    nextAttemptAt: status === 'down' ? nextAttemptAt : null,
    staleAfterMs: OPENWATERS_STALE_MS,
    watchdog: 'poll',
  };
}

/**
 * Poll the default regional bboxes in order, merging each into the store.
 * Stops at the first failure (backoff applies) and never overlaps itself.
 */
async function pollRegions() {
  if (_regionPollRunning) return;
  _regionPollRunning = true;
  try {
    for (const bbox of OPENWATERS_DEFAULT_BBOXES) {
      if (isBackingOff()) break;
      try {
        await pollOpenWaters(bbox);
      } catch (error) {
        // A failed region stops the sweep (backoff applies) but must stay
        // visible: a silent break here once hid a 400 behind a 'down' status.
        console.warn(
          '[Open Waters AIS] regional poll failed, stopping sweep',
          error?.message || '',
        );
        break;
      }
    }
  } finally {
    _regionPollRunning = false;
  }
}

/**
 * Start the background regional poller. Unref'd so it never holds the dev
 * server open, and idempotent so a Vite in-process restart cannot stack
 * intervals. Seeds one sweep immediately so a wide view has data without
 * waiting for the first tick.
 */
function ensureRegionPoller() {
  if (_regionPollTimer) return;
  _regionPollTimer = setInterval(() => {
    pollRegions().catch((error) => {
      console.warn(
        '[Open Waters AIS] regional poll failed',
        error?.message || '',
      );
    });
  }, OPENWATERS_REGION_POLL_MS);
  _regionPollTimer.unref?.();
  pollRegions().catch((error) => {
    console.warn(
      '[Open Waters AIS] regional poll failed',
      error?.message || '',
    );
  });
}

/**
 * Tear down the regional poll timer. Poll state and the per-bbox cache are
 * deliberately KEPT across a Vite in-process restart, so a reload does not
 * throw away fresh vessel rows or re-hammer the upstream.
 */
function disposeOpenWaters() {
  if (_regionPollTimer) {
    clearInterval(_regionPollTimer);
    _regionPollTimer = null;
  }
}

/**
 * Reset all poll state, cache and timers. Tests only: the module is a
 * singleton, so tests that stub fetch need a clean slate between cases.
 */
export function resetOpenWatersPollerForTest() {
  disposeOpenWaters();
  _pollState = {
    lastSuccessAt: null,
    lastFailureAt: null,
    failureCount: 0,
    lastError: null,
    nextAttemptAt: null,
  };
  _bboxCache = new Map();
  _inflightPolls = new Map();
  _regionPollRunning = false;
}
