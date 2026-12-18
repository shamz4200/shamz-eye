import { createTransitHistory } from './transitHistoryStore.js';
/**
 * GTFS-Realtime transit proxy for the Transit data layer.
 *
 * Only URLs registered in `src/data/transitFeeds.js` are ever fetched — the
 * browser names a registered id, never a URL. Pure request/cache mechanics
 * live in `src/data/transitProxy.js` so the offline suite covers them.
 */

import { coalesceProxyRequest, readResponseBytesCapped } from './httpBody.js';
import { makeRateLimiter } from './rateLimit.js';
import { publicTransitCatalog } from '../data/transitFeeds.js';
import {
  TFL_ARRIVALS_BATCH_LINES,
  TFL_ARRIVALS_TIMEOUT_MS,
  TFL_SNAPSHOT_RADIUS_KM_DEFAULT,
  TFL_SNAPSHOT_RADIUS_KM_MAX,
  TFL_SNAPSHOT_RADIUS_KM_MIN,
  TFL_STATUS_CACHE_MS,
  TFL_STOPS_CACHE_MS,
  TFL_STOPS_TIMEOUT_MS,
  TRANSIT_ADMISSION_MAX_GLOBAL,
  TRANSIT_ADMISSION_MAX_PER_FEED,
  TRANSIT_ADMISSION_WINDOW_MS,
  TRANSIT_MAX_REDIRECTS,
  TRANSIT_PROXY_MAX_BODY_BYTES,
  TRANSIT_PROXY_TIMEOUT_MS,
  TRANSIT_PROXY_TTL_MS,
  TransitFeedShapeError,
  buildTflSnapshot,
  buildTransitSnapshot,
  buildTransitlandSnapshot,
  indexTflStops,
  isAcceptableTransitUpstreamUrl,
  isTransitRedirectStatus,
  nextTransitBackoffMs,
  normalizeTflDepartures,
  normalizeTflTubeStatus,
  normalizeTransitlandDepartures,
  normalizeTransitlandStops,
  resolveTransitRoute,
  tflArrivalsUrl,
  tflStatusUrl,
  tflStopArrivalsUrl,
  tflStopsUrl,
  transitCacheState,
  transitFeedTtlMs,
  transitRedirectDecision,
  transitResponseHeaders,
  transitUpstreamHeaders,
  transitlandDeparturesUrl,
  transitlandStopsUrl,
  transitlandVehiclePositionsUrl,
} from '../data/transitProxy.js';

/**
 * Fetch a registered feed, resolving each redirect hop BEFORE following it.
 *
 * `redirect: 'follow'` hands the hop to the runtime and only lets us inspect
 * where it landed — by which point a disallowed host has already been
 * contacted and has already answered. Each hop is therefore requested with
 * `redirect: 'manual'` and its `Location` checked against the feed's own https
 * origin first, the rule the CCTV frame proxy applies to camera images.
 *
 * @param {object} feed Registry entry.
 * @param {AbortSignal} signal Abort signal for the whole hop chain.
 * @param {typeof fetch} [fetchImpl] Injected for tests.
 * @param {{etag?: string|null, lastModified?: string|null}} [validators] Cached validators.
 * @returns {Promise<{response: Response, finalUrl: string}>}
 */
export async function fetchTransitFeed(
  feed,
  signal,
  fetchImpl = fetch,
  validators = null,
  { accept } = {},
) {
  let current = feed.url;
  for (let hop = 0; hop <= TRANSIT_MAX_REDIRECTS; hop += 1) {
    const response = await fetchImpl(current, {
      signal,
      headers: transitUpstreamHeaders(feed, validators, { accept }),
      redirect: 'manual',
    });
    // Only a real redirect is followed. A 304 is the successful answer to our
    // own conditional request and has no Location; sending it round this loop
    // fails a feed that is simply unchanged.
    if (!isTransitRedirectStatus(response?.status)) {
      return { response, finalUrl: current };
    }
    const decision = transitRedirectDecision(
      feed.url,
      current,
      response.headers.get('location'),
      feed.redirectOrigins,
    );
    try {
      await response.body?.cancel();
    } catch {
      /* no-op */
    }
    if (!decision.ok) throw new Error(`upstream ${decision.reason}`);
    if (hop === TRANSIT_MAX_REDIRECTS) {
      throw new Error('upstream redirected too many times');
    }
    current = decision.url;
  }
  throw new Error('upstream redirected too many times');
}

/**
 * Vite plugin: GTFS-Realtime VehiclePositions proxy for the Transit layer.
 *
 *   GET /api/transit/feeds              → public catalog (coverage + credit)
 *   GET /api/transit/vehicles/<feedId>  → decoded snapshot as JSON
 *   GET /api/transit/tfl/status         → Tube/DLR/Overground/Elizabeth-line/Tram line statuses
 *   GET /api/transit/stops?feed=&lat=&lon=&radiusKm=  → stops near a point
 *   GET /api/transit/departures?feed=&stop=  → live departures at one stop
 *
 * Only URLs in `src/data/transitFeeds.js` are ever fetched — the browser
 * names a registered id, never a URL (SECURITY.md). Redirects are resolved hop
 * by hop and must stay on the feed's own https origin, except for hosts listed
 * in that feed's `redirectOrigins` allowlist (CapMetro's Socrata download hands
 * off to its S3 file store). Bytes are capped at
 * TRANSIT_PROXY_MAX_BODY_BYTES and decoded server-side, so the browser never
 * parses protobuf. Per feed: 15 s memory cache, single-flight refresh, and
 * serve-stale-on-failure for up to 10 minutes (the launch-library pattern).
 * No disk cache — transit positions are worthless after a few minutes.
 *
 * Kind feeds (see `src/data/transitFeeds.js`): a `tfl` feed is built from the
 * TfL Unified API (stops search → line arrivals, buses at their next stop),
 * keyless with an optional app key from the environment; a `transitland`
 * feed is Transitland's operator vehicle_positions (GeoJSON), which needs
 * `TRANSITLAND_API_KEY` from the environment and answers an honest
 * key-not-configured 503 without it. Keys are read at request time and never
 * logged, committed, or baked into a registry URL.
 *
 * Two backstops sit in front of every upstream request. A fixed-window
 * admission limiter bounds how often this process may ask any one operator,
 * and all of them together, no matter how many browser tabs are open. A
 * per-feed cooldown ladder then keeps a feed that is genuinely down from being
 * re-asked once per poll for a whole session: consecutive failures push the
 * next permitted attempt out to five minutes, and one success resets it.
 *
 * @param {{fetchImpl?: typeof fetch}} [options]
 * @returns {{handle: (request: Request) => Promise<Response>, close: () => void}}
 */
export function createTransitService({ fetchImpl = fetch } = {}) {
  /** @type {Map<string, {at:number, body:string, host:string}>} feedId → snapshot */
  const cache = new Map();
  const history = createTransitHistory();
  // History-read limiter, NOT the upstream admission limiter below.
  // `admit` (constants from transitProxy.js: 8/feed/min, 40 global) bounds
  // how often this process may ask an OPERATOR for a fresh snapshot; this
  // one bounds how often a browser may re-read the LOCAL trail history
  // (30/feed/min, 120 global — cheap in-memory reads, no upstream call).
  // Two limiters, two jobs, two budgets; neither replaces the other.
  const admitHistory = makeRateLimiter({
    windowMs: 60000,
    max: 30,
    globalMax: 120,
  });
  let closed = false;
  const inFlight = new Map();
  const controllers = new Set();
  /** @type {Map<string, {failures:number, nextAttemptAt:number, reason:string}>} */
  const cooldown = new Map();
  const admit = makeRateLimiter({
    windowMs: TRANSIT_ADMISSION_WINDOW_MS,
    max: TRANSIT_ADMISSION_MAX_PER_FEED,
    globalMax: TRANSIT_ADMISSION_MAX_GLOBAL,
  });
  const ttlSeconds = Math.ceil(TRANSIT_PROXY_TTL_MS / 1000);

  /** TfL stop circles: `${lat}|${lon}|${radiusKm}` → {at, stops: Map}. */
  const tflStopsCache = new Map();
  /** Tube status: {at, body} — one entry, a minute of trust. */
  let tflStatusCache = null;

  function reply(status, body, headers) {
    return new Response(body, { status, headers });
  }

  function noteFailure(feedId, reason, now) {
    const previous = cooldown.get(feedId);
    const failures = (previous?.failures || 0) + 1;
    const wait = nextTransitBackoffMs(failures);
    cooldown.set(feedId, { failures, nextAttemptAt: now + wait, reason });
    return wait;
  }

  /** Read an environment key at request time, never at import time. */
  function envKey(name) {
    const value = globalThis.process?.env?.[name];
    return typeof value === 'string' && value.trim() ? value.trim() : null;
  }

  function tflCreds() {
    return { appId: envKey('TFL_APP_ID'), appKey: envKey('TFL_APP_KEY') };
  }

  /**
   * The camera circle a TfL snapshot is built around, from the request query.
   * Invalid or absent values fall back to the feed centre and the default
   * radius; the radius is clamped so one request can never ask TfL for the
   * whole of London in a single snapshot.
   * @param {object} feed Registry entry.
   * @param {URLSearchParams} params Request query.
   * @returns {{lat:number, lon:number, radiusKm:number}|null}
   */
  function parseVehicleQuery(feed, params) {
    if (feed.kind !== 'tfl') return null;
    // URLSearchParams.get returns null for a missing key, and Number(null)
    // is 0 — a finite, in-range latitude that sailed past the fallback
    // below and asked TfL for stops at 0,0 (Null Island), which TfL 400s.
    // The layer never sends lat/lon, so a missing key must fall back to
    // the feed centre, not to zero.
    const latRaw = params.get('lat');
    const lonRaw = params.get('lon');
    const radiusRaw = params.get('radiusKm');
    const lat = latRaw === null ? NaN : Number(latRaw);
    const lon = lonRaw === null ? NaN : Number(lonRaw);
    const radius = radiusRaw === null ? NaN : Number(radiusRaw);
    return {
      lat: Number.isFinite(lat) && Math.abs(lat) <= 90 ? lat : feed.center.lat,
      lon:
        Number.isFinite(lon) && Math.abs(lon) <= 180 ? lon : feed.center.lon,
      radiusKm: Number.isFinite(radius)
        ? Math.min(
            TFL_SNAPSHOT_RADIUS_KM_MAX,
            Math.max(TFL_SNAPSHOT_RADIUS_KM_MIN, radius),
          )
        : TFL_SNAPSHOT_RADIUS_KM_DEFAULT,
    };
  }

  /**
   * Snapshot cache key. A TfL snapshot belongs to one camera circle, so the
   * circle rides in the key (rounded to ~1 km — a small camera move reuses
   * the snapshot it already has); every other feed has one snapshot.
   * @param {object} feed Registry entry.
   * @param {{lat:number, lon:number, radiusKm:number}|null} query
   * @returns {string}
   */
  function snapshotCacheKey(feed, query) {
    if (feed.kind === 'tfl' && query) {
      return `${feed.id}|${query.lat.toFixed(2)}|${query.lon.toFixed(2)}|${query.radiusKm}`;
    }
    return feed.id;
  }

  /**
   * Tube line statuses, cached a minute. The panel asks once a minute at
   * most; TfL is not asked again inside that window.
   * @returns {Promise<Response>}
   */
  async function handleTflStatus() {
    const now = Date.now();
    if (tflStatusCache && now - tflStatusCache.at < TFL_STATUS_CACHE_MS) {
      return reply(200, tflStatusCache.body, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=60',
      });
    }
    const controller = new AbortController();
    controllers.add(controller);
    const timeout = setTimeout(
      () => controller.abort(),
      TRANSIT_PROXY_TIMEOUT_MS,
    );
    try {
      const tflFeed = { url: 'https://api.tfl.gov.uk/' };
      const { json } = await fetchJsonUpstream(
        tflFeed,
        tflStatusUrl(tflCreds()),
        controller.signal,
      );
      const body = JSON.stringify(normalizeTflTubeStatus(json, now));
      tflStatusCache = { at: now, body };
      return reply(200, body, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=60',
      });
    } catch (error) {
      return reply(
        503,
        JSON.stringify({
          error: 'TfL status unavailable',
          retryInSec: 60,
        }),
        {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
          'Retry-After': '60',
        },
      );
    } finally {
      clearTimeout(timeout);
      controller.abort();
      controllers.delete(controller);
    }
  }

  /**
   * Stops near a point, for the departures board. TfL answers from the same
   * cached circle the snapshots use; Transitland answers from its stops
   * endpoint and needs the key.
   * @param {object} route Resolved route ({feed, lat, lon, radiusKm}).
   * @returns {Promise<Response>}
   */
  async function handleStops(route) {
    const { feed, lat, lon, radiusKm } = route;
    const controller = new AbortController();
    controllers.add(controller);
    const timeout = setTimeout(
      () => controller.abort(),
      feed.kind === 'tfl'
        ? TFL_STOPS_TIMEOUT_MS
        : TRANSIT_PROXY_TIMEOUT_MS,
    );
    try {
      if (feed.kind === 'tfl') {
        const stops = await getTflStops(lat, lon, radiusKm, controller.signal);
        const rows = [...stops.entries()]
          .map(([id, stop]) => ({
            id,
            name: stop.name,
            lat: stop.lat,
            lon: stop.lon,
            lines: stop.lines,
          }))
          .sort((a, b) => a.name.localeCompare(b.name));
        return reply(
          200,
          JSON.stringify({ feedId: feed.id, stops: rows }),
          {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'public, max-age=60',
          },
        );
      }
      const apiKey = envKey(feed.keyEnv || 'TRANSITLAND_API_KEY');
      if (!apiKey) {
        return reply(
          503,
          JSON.stringify({
            error: 'transitland-key-not-configured',
            feedId: feed.id,
            retryInSec: 3600,
          }),
          {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
            'Retry-After': '3600',
          },
        );
      }
      const { json } = await fetchJsonUpstream(
        feed,
        transitlandStopsUrl(
          lat,
          lon,
          radiusKm,
          feed.operatorOnestopId,
          apiKey,
        ),
        controller.signal,
      );
      return reply(
        200,
        JSON.stringify({
          feedId: feed.id,
          stops: normalizeTransitlandStops(json),
        }),
        {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=60',
        },
      );
    } catch (error) {
      return reply(
        503,
        JSON.stringify({
          error: 'Transit stops unavailable',
          feedId: feed.id,
          retryInSec: 60,
        }),
        {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
          'Retry-After': '60',
        },
      );
    } finally {
      clearTimeout(timeout);
      controller.abort();
      controllers.delete(controller);
    }
  }

  /**
   * Live departures at one stop, for the departures board. TfL answers
   * keyless from its StopPoint Arrivals; Transitland answers from its stop
   * departures endpoint and needs the key.
   * @param {object} route Resolved route ({feed, stop}).
   * @returns {Promise<Response>}
   */
  async function handleDepartures(route) {
    const { feed, stop } = route;
    const controller = new AbortController();
    controllers.add(controller);
    const timeout = setTimeout(
      () => controller.abort(),
      TRANSIT_PROXY_TIMEOUT_MS,
    );
    try {
      if (feed.kind === 'tfl') {
        const { json } = await fetchJsonUpstream(
          feed,
          tflStopArrivalsUrl(stop, tflCreds()),
          controller.signal,
        );
        return reply(
          200,
          JSON.stringify({
            feedId: feed.id,
            stop,
            ...normalizeTflDepartures(json, Date.now()),
          }),
          {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'public, max-age=30',
          },
        );
      }
      const apiKey = envKey(feed.keyEnv || 'TRANSITLAND_API_KEY');
      if (!apiKey) {
        return reply(
          503,
          JSON.stringify({
            error: 'transitland-key-not-configured',
            feedId: feed.id,
            retryInSec: 3600,
          }),
          {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
            'Retry-After': '3600',
          },
        );
      }
      const { json } = await fetchJsonUpstream(
        feed,
        transitlandDeparturesUrl(stop, apiKey),
        controller.signal,
      );
      return reply(
        200,
        JSON.stringify({
          feedId: feed.id,
          stop,
          ...normalizeTransitlandDepartures(json, Date.now()),
        }),
        {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'public, max-age=30',
        },
      );
    } catch (error) {
      return reply(
        503,
        JSON.stringify({
          error: 'Transit departures unavailable',
          feedId: feed.id,
          retryInSec: 60,
        }),
        {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
          'Retry-After': '60',
        },
      );
    } finally {
      clearTimeout(timeout);
      controller.abort();
      controllers.delete(controller);
    }
  }

  /**
   * Fetch one JSON upstream with the same redirect discipline as the protobuf
   * path (each hop judged before it is followed, same https origin only, plus
   * the feed's `redirectOrigins` allowlist),
   * a caller timeout, and the shared byte cap. Returns the parsed body.
   * @param {object} feed Registry entry (defines the allowed origin).
   * @param {string} url Upstream URL.
   * @param {AbortSignal} signal Abort signal for the whole call. The caller
   * owns the timeout: the refresh controller (or the handler's own timer)
   * aborts this signal, so this helper takes no timeout of its own.
   * @returns {Promise<{json: unknown, finalUrl: string}>}
   */
  async function fetchJsonUpstream(feed, url, signal) {
    let current = url;
    for (let hop = 0; hop <= TRANSIT_MAX_REDIRECTS; hop += 1) {
      const response = await fetchImpl(current, {
        signal,
        headers: transitUpstreamHeaders(feed, null, {
          accept: 'application/json',
        }),
        redirect: 'manual',
      });
      if (!isTransitRedirectStatus(response?.status)) {
        if (!response.ok) {
          const error = new Error(`upstream HTTP ${response.status}`);
          error.upstreamStatus = response.status;
          throw error;
        }
        if (!isAcceptableTransitUpstreamUrl(current)) {
          throw new Error('upstream is not https');
        }
        const bytes = await readResponseBytesCapped(
          response,
          TRANSIT_PROXY_MAX_BODY_BYTES,
        );
        return {
          json: JSON.parse(new TextDecoder().decode(bytes)),
          finalUrl: current,
        };
      }
      const decision = transitRedirectDecision(
        feed.url,
        current,
        response.headers.get('location'),
        feed.redirectOrigins,
      );
      try {
        await response.body?.cancel();
      } catch {
        /* no-op */
      }
      if (!decision.ok) throw new Error(`upstream ${decision.reason}`);
      if (hop === TRANSIT_MAX_REDIRECTS) {
        throw new Error('upstream redirected too many times');
      }
      current = decision.url;
    }
    throw new Error('upstream redirected too many times');
  }

  /**
   * TfL stops in a circle, cached a day. The search is the slow call (the
   * TfL side does the spatial work), so a fetched circle is trusted and the
   * map is bounded to eight circles — a session that pans across London
   * keeps its recent circles and forgets the oldest.
   * @param {number} lat
   * @param {number} lon
   * @param {number} radiusKm
   * @param {AbortSignal} signal
   * @returns {Promise<Map<string, {lat:number, lon:number, name:string, lines:string[]}>>}
   */
  async function getTflStops(lat, lon, radiusKm, signal) {
    const key = `${lat.toFixed(3)}|${lon.toFixed(3)}|${radiusKm}`;
    const cached = tflStopsCache.get(key);
    if (cached && Date.now() - cached.at < TFL_STOPS_CACHE_MS) {
      return cached.stops;
    }
    const feed = { url: 'https://api.tfl.gov.uk/' };
    const { json } = await fetchJsonUpstream(
      feed,
      tflStopsUrl(lat, lon, radiusKm, tflCreds()),
      signal,
    );
    const stops = indexTflStops(json?.stopPoints);
    tflStopsCache.set(key, { at: Date.now(), stops });
    while (tflStopsCache.size > 8) {
      tflStopsCache.delete(tflStopsCache.keys().next().value);
    }
    return stops;
  }

  /**
   * One TfL snapshot: stops in the camera circle, then the lines serving
   * those stops, batched through the Arrivals API. The arrivals batches run
   * three at a time — TfL answers keyless, and a single refresh that asked
   * for 150 lines one call at a time would outlive its own poll interval.
   * @param {object} feed Registry entry.
   * @param {{lat:number, lon:number, radiusKm:number}} query Camera circle.
   * @param {AbortSignal} signal
   * @param {number} now Fetch time (ms epoch).
   * @returns {Promise<{body:string, host:string}>}
   */
  async function refreshTfl(feed, query, signal, now) {
    const lat = query?.lat ?? feed.center.lat;
    const lon = query?.lon ?? feed.center.lon;
    const radiusKm = Math.min(
      TFL_SNAPSHOT_RADIUS_KM_MAX,
      Math.max(
        TFL_SNAPSHOT_RADIUS_KM_MIN,
        Number(query?.radiusKm) || TFL_SNAPSHOT_RADIUS_KM_DEFAULT,
      ),
    );
    const stops = await getTflStops(lat, lon, radiusKm, signal);
    if (closed) throw new Error('Transit provider closed');
    const lineIds = [
      ...new Set([...stops.values()].flatMap((stop) => stop.lines)),
    ].sort();
    const arrivals = [];
    for (
      let i = 0;
      i < lineIds.length;
      i += TFL_ARRIVALS_BATCH_LINES * 3
    ) {
      const chunks = [];
      for (
        let j = i;
        j < Math.min(lineIds.length, i + TFL_ARRIVALS_BATCH_LINES * 3);
        j += TFL_ARRIVALS_BATCH_LINES
      ) {
        chunks.push(lineIds.slice(j, j + TFL_ARRIVALS_BATCH_LINES));
      }
      const results = await Promise.all(
        chunks.map((chunk) =>
          fetchJsonUpstream(
            feed,
            tflArrivalsUrl(chunk, tflCreds()),
            signal,
          ).then(({ json }) => (Array.isArray(json) ? json : [])),
        ),
      );
      for (const batch of results) arrivals.push(...batch);
      if (closed) throw new Error('Transit provider closed');
    }
    const snapshot = buildTflSnapshot(feed, arrivals, stops, now);
    history.ingest(feed, snapshot.vehicles, Date.now());
    return {
      body: JSON.stringify(snapshot),
      host: 'api.tfl.gov.uk',
    };
  }

  /**
   * One Transitland snapshot: the operator's vehicle_positions as GeoJSON.
   * Without the key there is nothing honest to fetch — the error carries a
   * flag so the handler answers key-not-configured instead of "unavailable".
   * @param {object} feed Registry entry.
   * @param {number} now Fetch time (ms epoch).
   * @returns {Promise<{body:string, host:string}>}
   */
  async function refreshTransitland(feed, signal, now) {
    const apiKey = envKey(feed.keyEnv || 'TRANSITLAND_API_KEY');
    if (!apiKey) {
      const error = new Error(
        `Transitland API key not configured (${feed.keyEnv || 'TRANSITLAND_API_KEY'})`,
      );
      error.transitKeyMissing = true;
      throw error;
    }
    const { json } = await fetchJsonUpstream(
      feed,
      transitlandVehiclePositionsUrl(feed.operatorOnestopId, apiKey),
      signal,
    );
    const snapshot = buildTransitlandSnapshot(feed, json, now);
    history.ingest(feed, snapshot.vehicles, Date.now());
    return {
      body: JSON.stringify(snapshot),
      host: 'transit.land',
    };
  }

  async function refresh(feed, now, query = null) {
    const controller = new AbortController();
    controllers.add(controller);
    // TfL's first refresh in a new circle waits on the stops search; the
    // overall timeout gives it room without letting a stuck upstream hang
    // the poll forever.
    const timeoutMs =
      feed.kind === 'tfl'
        ? TFL_STOPS_TIMEOUT_MS + TFL_ARRIVALS_TIMEOUT_MS
        : TRANSIT_PROXY_TIMEOUT_MS;
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const cacheKey = snapshotCacheKey(feed, query);
    const previous = cache.get(cacheKey);
    try {
      if (feed.kind === 'tfl' || feed.kind === 'transitland') {
        const fresh =
          feed.kind === 'tfl'
            ? await refreshTfl(feed, query, controller.signal, now)
            : await refreshTransitland(feed, controller.signal, now);
        if (closed) throw new Error('Transit provider closed');
        const entry = {
          at: now,
          contactedAt: now,
          body: fresh.body,
          host: fresh.host,
          etag: null,
          lastModified: null,
        };
        cache.set(cacheKey, entry);
        cooldown.delete(feed.id);
        return entry;
      }
      const { response, finalUrl } = await fetchTransitFeed(
        feed,
        controller.signal,
        fetchImpl,
        previous
          ? { etag: previous.etag, lastModified: previous.lastModified }
          : null,
      );
      if (closed) throw new Error('Transit provider closed');
      if (!isAcceptableTransitUpstreamUrl(finalUrl)) {
        throw new Error('upstream is not https');
      }
      // Nothing changed upstream: keep the snapshot we have and restart its
      // freshness window rather than asking for a body we already hold.
      if (response.status === 304 && previous) {
        try {
          await response.body?.cancel();
        } catch {
          /* no-op */
        }
        // `at` restarts the freshness window; `contactedAt` records that the
        // operator answered just now. They are different facts: the body still
        // carries the fetch time of the payload it holds, and reading that as
        // "when did we last hear from them" would age a feed that is answering
        // every single request into silence.
        const revalidated = { ...previous, at: now, contactedAt: now };
        cache.set(cacheKey, revalidated);
        cooldown.delete(feed.id);
        return revalidated;
      }
      if (!response.ok) {
        const error = new Error(`upstream HTTP ${response.status}`);
        error.upstreamStatus = response.status;
        throw error;
      }
      const bytes = await readResponseBytesCapped(
        response,
        TRANSIT_PROXY_MAX_BODY_BYTES,
      );
      const snapshot = buildTransitSnapshot(feed, bytes, now);
      if (closed) throw new Error('Transit provider closed');
      history.ingest(feed, snapshot.vehicles, Date.now());
      const entry = {
        at: snapshot.fetchedAt,
        contactedAt: snapshot.fetchedAt,
        body: JSON.stringify(snapshot),
        host: new URL(finalUrl).hostname,
        etag: response.headers.get('etag'),
        lastModified: response.headers.get('last-modified'),
      };
      cache.set(cacheKey, entry);
      cooldown.delete(feed.id);
      return entry;
    } finally {
      clearTimeout(timeout);
      controller.abort();
      controllers.delete(controller);
    }
  }

  async function handle(incoming) {
    const url = new URL(incoming.url);
    if (!url.pathname.startsWith('/api/transit/'))
      return reply(404, JSON.stringify({ error: 'Unknown transit feed' }), {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
    const req = {
      method: incoming.method,
      url: url.pathname.slice('/api/transit'.length) + url.search,
    };
    if (closed)
      return reply(503, JSON.stringify({ error: 'Transit provider closed' }), {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
    if (req.method !== 'GET') {
      return reply(
        405,
        JSON.stringify({ error: 'Method Not Allowed' }),
        transitResponseHeaders('NONE'),
      );
    }
    const route = resolveTransitRoute(req.url);
    if (!route) {
      return reply(404, JSON.stringify({ error: 'Unknown transit feed' }), {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
    }
    if (route.route === 'feeds') {
      return reply(200, JSON.stringify({ feeds: publicTransitCatalog() }), {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=3600',
      });
    }
    if (route.route === 'tfl-status') {
      return handleTflStatus();
    }
    if (route.route === 'stops') {
      return handleStops(route);
    }
    if (route.route === 'departures') {
      return handleDepartures(route);
    }
    const { feed } = route;
    const now = Date.now();
    if (route.route === 'trail') {
      if (!admitHistory(feed.id)) {
        return reply(
          429,
          JSON.stringify({ error: 'Transit history read limit reached' }),
          {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
            'Retry-After': '60',
          },
        );
      }
      return reply(
        200,
        JSON.stringify(history.get(feed.id, route.vehicleId, now)),
        { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      );
    }
    const query = parseVehicleQuery(
      feed,
      new URLSearchParams(url.search || ''),
    );
    const cacheKey = snapshotCacheKey(feed, query);
    const cached = cache.get(cacheKey);
    const state = transitCacheState(cached, now, transitFeedTtlMs(feed));
    if (state === 'fresh') {
      return reply(
        200,
        cached.body,
        transitResponseHeaders('HIT', cached.host, cached.contactedAt),
      );
    }

    // Answer without contacting the operator: the cached snapshot when there
    // is one, otherwise an honest "unavailable, come back in N seconds".
    const answerWithoutUpstream = (reason, retryAfterS) => {
      if (state === 'stale' && cached) {
        // The contact time stays as old as it is: a feed being served from
        // cache during an outage has NOT answered, and saying otherwise
        // would keep a dead feed on the globe.
        return reply(
          200,
          cached.body,
          transitResponseHeaders(
            'STALE-ERROR',
            cached.host,
            cached.contactedAt,
          ),
        );
      }
      return reply(
        503,
        JSON.stringify({
          error: 'Transit feed unavailable',
          feedId: feed.id,
          retryInSec: retryAfterS,
        }),
        {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
          'X-GEV-Cache': 'NONE',
          'Retry-After': String(retryAfterS),
          'X-Transit-Backoff': reason,
        },
      );
    };

    const waiting = cooldown.get(feed.id);
    if (waiting && waiting.nextAttemptAt > now && !inFlight.has(cacheKey)) {
      return answerWithoutUpstream(
        'cooldown',
        Math.max(1, Math.ceil((waiting.nextAttemptAt - now) / 1000)),
      );
    }
    if (!inFlight.has(cacheKey) && !admit(feed.id)) {
      return answerWithoutUpstream('rate-limited', ttlSeconds);
    }

    const request = coalesceProxyRequest(inFlight, cacheKey, () =>
      refresh(feed, now, query),
    );
    try {
      const fresh = await request.promise;
      return reply(
        200,
        fresh.body,
        transitResponseHeaders(
          request.shared ? 'INFLIGHT' : 'MISS',
          fresh.host,
          fresh.contactedAt,
        ),
      );
    } catch (error) {
      const differential = error instanceof TransitFeedShapeError;
      // A shape fault condemns what we already hold. The cached copy was
      // decoded under the assumption this feed is a full snapshot, and that
      // assumption has just been shown false — leaving it in place would let
      // the very next request serve it back as a 200.
      if (differential) cache.delete(cacheKey);
      if (!request.shared) {
        const wait = noteFailure(
          feed.id,
          error?.message || String(error),
          Date.now(),
        );
        console.warn(
          `[transit-proxy] ${feed.id} unavailable: ${error?.message || error} — next attempt in ${Math.round(wait / 1000)}s`,
        );
      }
      // A missing Transitland key is a configuration gap, not an outage:
      // the feed answers with its own error so the panel can say the key is
      // missing instead of that the operator is down.
      if (error?.transitKeyMissing) {
        return reply(
          503,
          JSON.stringify({
            error: 'transitland-key-not-configured',
            feedId: feed.id,
            retryInSec: 3600,
          }),
          {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
            'X-GEV-Cache': 'NONE',
            'Retry-After': '3600',
          },
        );
      }
      // A differential feed is a shape fault, not an outage: serving the old
      // snapshot would hide a feed this decoder must not render at all.
      if (state === 'stale' && cached && !differential) {
        // The contact time is the last SUCCESSFUL one. This request failed,
        // so it does not advance — otherwise a dead feed would look like one
        // answering on time.
        return reply(
          200,
          cached.body,
          transitResponseHeaders(
            'STALE-ERROR',
            cached.host,
            cached.contactedAt,
          ),
        );
      }
      const pending = cooldown.get(feed.id);
      const retryAfterS = pending
        ? Math.max(1, Math.ceil((pending.nextAttemptAt - Date.now()) / 1000))
        : ttlSeconds;
      return reply(
        differential ||
          error?.code === 'RESPONSE_TOO_LARGE' ||
          Number.isInteger(error?.upstreamStatus)
          ? 502
          : 504,
        JSON.stringify({
          error: differential
            ? 'Transit feed is differential and is not supported'
            : 'Transit feed unavailable',
          feedId: feed.id,
          retryInSec: retryAfterS,
        }),
        {
          'Content-Type': 'application/json',
          'Cache-Control': 'no-store',
          'X-GEV-Cache': 'NONE',
          'Retry-After': String(retryAfterS),
        },
      );
    }
  }

  function close() {
    closed = true;
    for (const controller of controllers) controller.abort();
    controllers.clear();
    history.clear();
    cache.clear();
    cooldown.clear();
    tflStopsCache.clear();
    tflStatusCache = null;
  }
  return { handle, close };
}
