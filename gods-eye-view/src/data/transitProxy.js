import { validTransitIdentifier } from '../sources/transitHistory.js';
export {
  validTransitIdentifier,
  fetchTransitHistory,
} from '../sources/transitHistory.js';

/**
 * @module transitProxy
 * @description Pure server-side mechanics for the `/api/transit` proxy.
 *
 * Kept free of Vite/Node middleware state (the terrainHeightsProxy pattern)
 * so path resolution, snapshot shaping, and the cache/stale policy can be
 * exercised by the offline node:test suite. The middleware in vite.config.js
 * only does I/O: fetch the registered upstream, hand the bytes here, send.
 */

import {
  GTFS_INCREMENTALITY_FULL_DATASET,
  decodeVehiclePositions,
  isPlausibleVehiclePosition,
} from './gtfsRealtime.js';
import { getTransitFeed } from './transitFeeds.js';
import { msg } from '../i18n/marker.js';

/** Fresh window: a snapshot younger than this is served without refetching. */
export const TRANSIT_PROXY_TTL_MS = 15_000;
/** Serve-stale window: after an upstream failure, a snapshot this old still ships (marked stale). */
export const TRANSIT_PROXY_STALE_MAX_MS = 10 * 60_000;
/** Upstream fetch timeout. National feeds (Entur ≈ 1.4 MB) need headroom. */
export const TRANSIT_PROXY_TIMEOUT_MS = 15_000;
/** Hard cap on upstream bytes: the largest registered feed is well under 1 MB. */
export const TRANSIT_PROXY_MAX_BODY_BYTES = 8 * 1024 * 1024;
/** Redirect hops followed before a feed is declared unreachable. */
export const TRANSIT_MAX_REDIRECTS = 3;
/**
 * The 3xx codes that actually mean "go somewhere else". 304 is NOT one of them:
 * it is the successful answer to a conditional request and carries no Location,
 * so treating the whole 3xx range as a redirect turns every healthy unchanged
 * feed into a failure and walks it up the backoff ladder.
 */
export const TRANSIT_REDIRECT_STATUSES = Object.freeze([
  301, 302, 303, 307, 308,
]);

/**
 * Whether an upstream status is a redirect this proxy should follow.
 * @param {number} status
 * @returns {boolean}
 */
export function isTransitRedirectStatus(status) {
  return TRANSIT_REDIRECT_STATUSES.includes(Number(status));
}
/**
 * Admission window for upstream requests. One browser polls a feed every 15 s
 * (4/min); the allowance leaves room for a second tab and a manual reload, and
 * the global figure bounds what this process can ask of ALL operators at once.
 */
export const TRANSIT_ADMISSION_WINDOW_MS = 60_000;
export const TRANSIT_ADMISSION_MAX_PER_FEED = 8;
export const TRANSIT_ADMISSION_MAX_GLOBAL = 40;
/**
 * Cooldown ladder after consecutive upstream failures, in ms. A cold feed that
 * is simply down must not be re-asked once per poll for the whole session: the
 * first retry is quick, the last rung is five minutes, and the ladder resets on
 * the first success.
 */
export const TRANSIT_BACKOFF_LADDER_MS = Object.freeze([
  5_000, 15_000, 60_000, 300_000,
]);

/**
 * Resolve `/vehicles/<feedId>` (the path after the `/api/transit` mount) to a
 * registered feed, plus the TfL/Transitland helper routes. Anything else —
 * a different route, an unknown id, path tricks — resolves to null and the
 * caller 404s. The helper routes carry their parameters in the query string,
 * which is validated here (a feed id that is not registered, a latitude that
 * is not a number, and a stop id with path characters all resolve to null
 * before any upstream is named).
 * @param {string} url Request URL relative to the mount point.
 * @returns {{ route: 'feeds' } | { route: 'vehicles', feed: object } | { route: 'tfl-status' } |
 *   { route: 'stops', feed: object, lat: number, lon: number, radiusKm: number } |
 *   { route: 'departures', feed: object, stop: string } | null}
 */
export function resolveTransitRoute(url) {
  const [pathname, queryString = ''] = String(url || '').split('?');
  if (pathname === '/feeds' || pathname === '/feeds/')
    return { route: 'feeds' };
  if (pathname === '/tfl/status' || pathname === '/tfl/status/')
    return { route: 'tfl-status' };
  const query = new URLSearchParams(queryString);
  if (pathname === '/stops' || pathname === '/stops/') {
    const feed = getTransitFeed(query.get('feed') || '');
    if (!feed || (feed.kind !== 'tfl' && feed.kind !== 'transitland'))
      return null;
    // URLSearchParams.get returns null for a missing key, and Number(null)
    // is 0 — a finite, in-range latitude that would pass validation below
    // and send the search to 0,0 instead of 404ing. Missing means invalid.
    const latRaw = query.get('lat');
    const lonRaw = query.get('lon');
    const lat = latRaw === null ? NaN : Number(latRaw);
    const lon = lonRaw === null ? NaN : Number(lonRaw);
    const radiusKm = Number(query.get('radiusKm') || '3');
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    if (!Number.isFinite(radiusKm) || radiusKm < 0.5 || radiusKm > 10)
      return null;
    return { route: 'stops', feed, lat, lon, radiusKm };
  }
  if (pathname === '/departures' || pathname === '/departures/') {
    const feed = getTransitFeed(query.get('feed') || '');
    if (!feed || (feed.kind !== 'tfl' && feed.kind !== 'transitland'))
      return null;
    const stop = query.get('stop') || '';
    if (!isTransitStopId(feed, stop)) return null;
    return { route: 'departures', feed, stop };
  }
  const match = /^\/(vehicles|trail)\/([^/]+)(?:\/([^/]+))?\/?$/.exec(pathname);
  if (!match) return null;
  let id, vehicleId;
  try {
    id = decodeURIComponent(match[2]);
    vehicleId = match[3] === undefined ? null : decodeURIComponent(match[3]);
  } catch {
    return null;
  }
  const feed = getTransitFeed(id);
  if (!feed) return null;
  if (match[1] === 'vehicles')
    return vehicleId === null ? { route: 'vehicles', feed } : null;
  return feed.historyRetention === true && validTransitIdentifier(vehicleId)
    ? { route: 'trail', feed, vehicleId }
    : null;
}

/**
 * Request headers for one upstream fetch.
 *
 * Three of these are obligations, not politeness. Feeds that ask consumers to
 * identify themselves get their header from the registry (Entur requires
 * `ET-Client-Name`; OVapi asks that the User-Agent say who you are). OVapi also
 * asks anyone polling faster than once a minute to send conditional-request
 * validators and to accept gzip, so both are sent to every feed: harmless
 * where it is not asked for, and it spares each operator a full body whenever
 * nothing has changed.
 *
 * @param {object} feed Registry entry.
 * @param {{etag?: string|null, lastModified?: string|null}} [validators] From the cached snapshot.
 * @returns {Record<string, string>}
 */
export function transitUpstreamHeaders(feed, validators = null, { accept } = {}) {
  return {
    'User-Agent':
      'gods-eye-view-transit-proxy/1.0 (+https://github.com/bilawalsidhu/gods-eye-view)',
    Accept:
      accept ||
      'application/x-protobuf, application/octet-stream;q=0.9, */*;q=0.1',
    'Accept-Encoding': 'gzip',
    ...(validators?.etag ? { 'If-None-Match': validators.etag } : {}),
    ...(validators?.lastModified
      ? { 'If-Modified-Since': validators.lastModified }
      : {}),
    ...(feed?.headers || {}),
  };
}

/**
 * Only https upstreams are fetched.
 * @param {string} url Request or response URL.
 * @returns {boolean}
 */
export function isAcceptableTransitUpstreamUrl(url) {
  try {
    return new URL(url).protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Decide whether one redirect hop may be followed, BEFORE it is requested.
 *
 * Checking the FINAL url after `redirect: 'follow'` is too late: by then the
 * disallowed host has already been contacted, has already seen this server's
 * request, and has already answered. So every hop is resolved here first and a
 * hop that leaves the feed's own origin, or drops to plain http, is refused —
 * the same rule the CCTV frame proxy applies to camera images. The one
 * exception is a feed's own `redirectOrigins` allowlist (registry): a hop to
 * a host listed there is allowed, because some upstreams legitimately hand
 * off to a file store on a signed URL — CapMetro's Socrata download 303s to
 * its S3 host, whose path and signature rotate per request, so the host (not
 * a URL) is what can be pinned. A feed without an allowlist keeps the
 * same-origin rule exactly as before, and an allowlist never permits an
 * http downgrade or a host not listed for that feed.
 *
 * @param {string} originUrl The registered feed URL (defines the allowed origin).
 * @param {string} currentUrl The URL that produced this redirect (for relative Location).
 * @param {string|null} location Raw `Location` header value.
 * @param {ReadonlyArray<string>} [allowedOrigins] Hosts this feed may redirect to.
 * @returns {{ ok: true, url: string } | { ok: false, reason: string }}
 */
export function transitRedirectDecision(
  originUrl,
  currentUrl,
  location,
  allowedOrigins = [],
) {
  if (!location)
    return { ok: false, reason: 'redirect without a Location header' };
  let origin;
  let next;
  try {
    origin = new URL(originUrl).origin;
    next = new URL(location, currentUrl);
  } catch {
    return { ok: false, reason: 'redirect target is not a valid URL' };
  }
  if (next.protocol !== 'https:')
    return { ok: false, reason: 'redirect left https' };
  if (next.origin !== origin) {
    const allowlisted = (allowedOrigins || []).some(
      (allowedHost) =>
        typeof allowedHost === 'string' &&
        allowedHost.toLowerCase() === next.host.toLowerCase(),
    );
    if (!allowlisted)
      return { ok: false, reason: `redirect left ${origin}` };
  }
  return { ok: true, url: next.toString() };
}

/**
 * Cooldown before the next upstream attempt after `failures` consecutive
 * failures. Zero while the feed is healthy.
 * @param {number} failures Consecutive failures (0 = none).
 * @returns {number} ms to wait before the next upstream attempt.
 */
export function nextTransitBackoffMs(failures) {
  const count = Number.isFinite(failures) ? Math.floor(failures) : 0;
  if (count <= 0) return 0;
  const index = Math.min(count, TRANSIT_BACKOFF_LADDER_MS.length) - 1;
  return TRANSIT_BACKOFF_LADDER_MS[index];
}

/**
 * Error thrown when a feed's shape is unusable rather than merely unavailable.
 * Carries `transitReason` so the middleware can answer honestly.
 */
export class TransitFeedShapeError extends Error {
  constructor(message, reason) {
    super(message);
    this.name = 'TransitFeedShapeError';
    this.transitReason = reason;
  }
}

/**
 * Give every vehicle a best-available report time, and say WHERE it came from.
 *
 * A feed that omits `VehiclePosition.timestamp` is not reporting "now" — it is
 * reporting nothing, and treating the moment WE fetched as the moment the bus
 * was there is how a five-minute-old fix gets drawn as live. The ladder is
 * explicit instead: the vehicle's own timestamp, else the feed header's
 * timestamp (the operator's own statement about the snapshot), else fetch time,
 * which is labelled as a guess so the layer can age it conservatively.
 *
 * @param {object[]} vehicles Normalized vehicle records.
 * @param {number|null} headerTimestamp Feed header timestamp (epoch seconds).
 * @param {number} fetchedAtS Fetch time (epoch seconds).
 * @returns {object[]} Records with `timestamp` and `timestampSource` set.
 */
export function repairVehicleTimestamps(vehicles, headerTimestamp, fetchedAtS) {
  const header =
    Number.isFinite(headerTimestamp) && headerTimestamp > 0
      ? headerTimestamp
      : null;
  return (vehicles || []).map((vehicle) => {
    if (Number.isFinite(vehicle.timestamp) && vehicle.timestamp > 0) {
      return { ...vehicle, timestampSource: 'vehicle' };
    }
    if (header !== null)
      return { ...vehicle, timestamp: header, timestampSource: 'header' };
    return { ...vehicle, timestamp: fetchedAtS, timestampSource: 'fetch' };
  });
}

/**
 * Decode upstream bytes into the JSON snapshot the browser consumes.
 *
 * A DIFFERENTIAL feed is refused outright. Differential GTFS-Realtime carries
 * only what changed, so reading one as if it were a full snapshot would make
 * every unmentioned vehicle look like it had vanished. Deletion semantics are
 * not implemented, so the honest answer is to decline the feed, not to render
 * a wrong one.
 *
 * @param {object} feed Registry entry.
 * @param {Uint8Array|ArrayBuffer} bytes Raw GTFS-RT FeedMessage.
 * @param {number} [now=Date.now()] Fetch time (ms epoch).
 * @returns {{ feedId: string, name: string, fetchedAt: number, feedTimestamp: number|null,
 *   version: string|null, entityCount: number, truncated: boolean, count: number, vehicles: object[] }}
 */
export function buildTransitSnapshot(feed, bytes, now = Date.now()) {
  const decoded = decodeVehiclePositions(bytes);
  if (decoded.incrementality !== GTFS_INCREMENTALITY_FULL_DATASET) {
    throw new TransitFeedShapeError(
      `feed is differential (incrementality ${decoded.incrementality})`,
      'differential',
    );
  }
  return {
    feedId: feed.id,
    name: feed.name,
    fetchedAt: now,
    feedTimestamp: decoded.timestamp,
    version: decoded.version,
    entityCount: decoded.entityCount,
    truncated: decoded.truncated,
    count: decoded.vehicles.length,
    vehicles: repairVehicleTimestamps(
      decoded.vehicles,
      decoded.timestamp,
      Math.floor(now / 1000),
    ),
  };
}

/**
 * Classify a cache entry for the request policy. A feed may carry its own
 * snapshot TTL (`feed.ttlMs` — TfL arrivals turn over faster than a protobuf
 * file, so its window is 30 s); the global 15 s TTL is the default.
 * @param {{ at: number }|null|undefined} entry Cached snapshot (`at` = fetch ms).
 * @param {number} now
 * @param {number} [ttlMs] Fresh window for this feed.
 * @returns {'none'|'fresh'|'stale'|'expired'}
 */
export function transitCacheState(entry, now, ttlMs = TRANSIT_PROXY_TTL_MS) {
  if (!entry || !Number.isFinite(entry.at)) return 'none';
  const age = now - entry.at;
  if (age < 0) return 'fresh';
  if (age < ttlMs) return 'fresh';
  if (age < TRANSIT_PROXY_STALE_MAX_MS) return 'stale';
  return 'expired';
}

/** Snapshot TTL for one feed: its own override, else the proxy default. */
export function transitFeedTtlMs(feed) {
  const ttl = Number(feed?.ttlMs);
  return Number.isFinite(ttl) && ttl > 0 ? ttl : TRANSIT_PROXY_TTL_MS;
}

// ---------------------------------------------------------------------------
// TfL + Transitland adapters (kind feeds; see src/data/transitFeeds.js)
// ---------------------------------------------------------------------------

/** A string with content, else null — the adapters never render a blank. */
function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

/** TfL Unified API base (the registry `url` of a kind:'tfl' feed). */
export const TFL_API_BASE = 'https://api.tfl.gov.uk';
/** Transitland v2 REST base (the registry `url` of a kind:'transitland' feed). */
export const TRANSITLAND_API_BASE = 'https://transit.land/api/v2/rest';
/**
 * How many line ids ride in one TfL Arrivals call. TfL answers a Line
 * Arrivals call with EVERY current arrival for those lines network-wide,
 * not just the ones inside the snapshot circle: at the 2 km minimum radius
 * around Trafalgar Square a 50-line batch measured 9.8 MB on 2026-12-07,
 * over the shared 8 MB TRANSIT_PROXY_MAX_BODY_BYTES cap, and the snapshot
 * failed with "Upstream response too large". Ten lines measure ~2 MB in
 * the same circle, with headroom for the 4 km maximum and the daytime
 * peak; the service still runs three batches at a time, so a 110-line
 * circle is eleven small calls, not one that cannot fit.
 */
export const TFL_ARRIVALS_BATCH_LINES = 10;
/** Arrivals further out than this are not vehicles on the map yet. */
export const TFL_ARRIVALS_MAX_TIME_TO_STATION_S = 1800;
/**
 * Snapshot circle around the camera centre, km (layer-clamped 2–4). The
 * default is the minimum, not the middle: TfL's StopPoint search is a heavy
 * spatial query and its gateway gives up on the bigger circles — the 3 km
 * search around Trafalgar Square measured 5.0 MB when it answered and
 * intermittently 504/400'd on 2026-12-07, while the 2 km search answered
 * in ~2 s (2.75 MB, 408 stops). The layer never varies the radius today,
 * so the default IS the circle; a view that needs more asks for it and
 * takes the flakiness with it.
 */
export const TFL_SNAPSHOT_RADIUS_KM_DEFAULT = 2;
export const TFL_SNAPSHOT_RADIUS_KM_MIN = 2;
export const TFL_SNAPSHOT_RADIUS_KM_MAX = 4;
/** TfL stop search is slow over this VM's egress; the service gives it room. */
export const TFL_STOPS_TIMEOUT_MS = 90_000;
export const TFL_ARRIVALS_TIMEOUT_MS = 30_000;
/** Stops barely move: a fetched circle is trusted for a day. */
export const TFL_STOPS_CACHE_MS = 24 * 60 * 60_000;
/** Tube status changes slowly; the service caches it for a minute. */
export const TFL_STATUS_CACHE_MS = 60_000;
/** Departures shown per stop in the board. */
export const TRANSIT_DEPARTURES_LIMIT = 12;
/** Line modes whose status the Tube panel reports. */
export const TFL_STATUS_MODES = Object.freeze([
  'tube',
  'dlr',
  'overground',
  'elizabeth-line',
  'tram',
]);

/**
 * Whether a stop identifier is shaped like one this feed publishes, so a
 * departures request cannot smuggle a path or a query into an upstream URL.
 * TfL stops are NaPTAN ids (`490003837S`); Transitland stops are Onestop IDs
 * (`o-9q9-bart`, `s-...~...`). Anything else — including a GTFS-RT feed,
 * which has no departures route — is refused.
 * @param {object} feed Registry entry.
 * @param {string} stop
 * @returns {boolean}
 */
export function isTransitStopId(feed, stop) {
  if (typeof stop !== 'string' || !stop) return false;
  if (feed?.kind === 'tfl') return /^[A-Za-z0-9]{1,32}$/.test(stop);
  if (feed?.kind === 'transitland')
    return /^[A-Za-z0-9][A-Za-z0-9~_-]{0,127}$/.test(stop);
  return false;
}

/**
 * TfL credentials for the query string. An app_id/app_key pair raises TfL's
 * rate limit; without one the API still answers keyless. The key is never
 * logged or baked into a registry URL — it travels only as these params.
 * @param {{ appId?: string|null, appKey?: string|null }} [creds]
 * @returns {string} `&app_id=…&app_key=…` or ''.
 */
export function tflAuthParams(creds = {}) {
  const id = typeof creds.appId === 'string' ? creds.appId.trim() : '';
  const key = typeof creds.appKey === 'string' ? creds.appKey.trim() : '';
  if (!id || !key) return '';
  return `&app_id=${encodeURIComponent(id)}&app_key=${encodeURIComponent(key)}`;
}

/** @param {string[]} lineIds @param {object} [creds] @returns {string} */
export function tflArrivalsUrl(lineIds, creds = {}) {
  const ids = [...new Set((lineIds || []).filter(Boolean))]
    .map(String)
    .join(',');
  return `${TFL_API_BASE}/Line/${encodeURIComponent(ids)}/Arrivals?detail=false${tflAuthParams(creds)}`;
}

/** @param {number} lat @param {number} lon @param {number} radiusKm @param {object} [creds] @returns {string} */
export function tflStopsUrl(lat, lon, radiusKm, creds = {}) {
  return (
    `${TFL_API_BASE}/StopPoint?lat=${lat}&lon=${lon}&radius=${Math.round(radiusKm * 1000)}` +
    `&stopTypes=NaptanPublicBusCoachTram${tflAuthParams(creds)}`
  );
}

/** @param {object} [creds] @returns {string} */
export function tflStatusUrl(creds = {}) {
  return `${TFL_API_BASE}/Line/Mode/${TFL_STATUS_MODES.join(',')}/Status?detail=false${tflAuthParams(creds)}`;
}

/** @param {string} naptanId @param {object} [creds] @returns {string} */
export function tflStopArrivalsUrl(naptanId, creds = {}) {
  return `${TFL_API_BASE}/StopPoint/${encodeURIComponent(naptanId)}/Arrivals?detail=false${tflAuthParams(creds)}`;
}

/**
 * Transitland vehicle_positions for one operator. The key rides as the
 * `apikey` query parameter, per Transitland's own client contract.
 * @param {string} operatorOnestopId
 * @param {string} apiKey
 * @returns {string}
 */
export function transitlandVehiclePositionsUrl(operatorOnestopId, apiKey) {
  return (
    `${TRANSITLAND_API_BASE}/vehicle_positions` +
    `?operator_onestop_id=${encodeURIComponent(operatorOnestopId)}` +
    `&apikey=${encodeURIComponent(apiKey)}`
  );
}

/** @param {number} lat @param {number} lon @param {number} radiusKm @param {string} operatorOnestopId @param {string} apiKey @returns {string} */
export function transitlandStopsUrl(lat, lon, radiusKm, operatorOnestopId, apiKey) {
  return (
    `${TRANSITLAND_API_BASE}/stops?lat=${lat}&lon=${lon}` +
    `&radius=${Math.round(radiusKm * 1000)}` +
    `&served_by=${encodeURIComponent(operatorOnestopId)}` +
    `&apikey=${encodeURIComponent(apiKey)}`
  );
}

/** @param {string} stopOnestopId @param {string} apiKey @returns {string} */
export function transitlandDeparturesUrl(stopOnestopId, apiKey) {
  return (
    `${TRANSITLAND_API_BASE}/stops/${encodeURIComponent(stopOnestopId)}/departures` +
    `?apikey=${encodeURIComponent(apiKey)}`
  );
}

/**
 * Index TfL StopPoint search results by the id arrivals use. The search
 * returns the station record (`id` is the NaPTAN id arrivals carry) plus its
 * lines; a record without coordinates cannot position anything and is left
 * out rather than indexed at 0,0.
 * @param {object[]} stopPoints Raw StopPoint records.
 * @returns {Map<string, {lat:number, lon:number, name:string, lines:string[]}>}
 */
export function indexTflStops(stopPoints) {
  const byId = new Map();
  for (const stop of Array.isArray(stopPoints) ? stopPoints : []) {
    const id = nonEmptyString(stop?.id) || nonEmptyString(stop?.naptanId);
    const lat = Number(stop?.lat);
    const lon = Number(stop?.lon);
    if (!id || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    if (Math.abs(lat) > 90 || Math.abs(lon) > 180) continue;
    if (byId.has(id)) continue;
    byId.set(id, {
      lat: Number(lat.toFixed(6)),
      lon: Number(lon.toFixed(6)),
      name: nonEmptyString(stop?.commonName) || id,
      lines: Array.isArray(stop?.lines)
        ? [...new Set(stop.lines.map((l) => l?.id).filter(Boolean))]
        : [],
    });
  }
  return byId;
}

/**
 * Turn TfL bus arrivals into the vehicle records the layer renders — one per
 * vehicle, at its NEXT STOP.
 *
 * TfL publishes no vehicle coordinates: an arrival says a bus is due at a
 * stop in N seconds. The honest position for that bus is the stop itself,
 * and the record says so (`status: 'INCOMING_AT'`, `stopId` the NaPTAN id),
 * so the selection card reads "arriving at stop …" rather than pretending
 * the bus is physically there. A vehicle appears once per stop along its
 * route, so the soonest arrival wins; arrivals whose stop was never resolved
 * are dropped and counted, not placed at 0,0.
 *
 * @param {object[]} arrivals Raw TfL Prediction records.
 * @param {Map<string, {lat:number, lon:number, name:string}>} stopById Stops by NaPTAN id.
 * @param {number} [nowS] Epoch seconds (fetch time, for the report stamp).
 * @returns {{ vehicles: object[], total: number, unknownStops: number, droppedNoStop: number }}
 */
export function normalizeTflArrivals(arrivals, stopById, nowS = Math.floor(Date.now() / 1000)) {
  const soonest = new Map();
  let unknownStops = 0;
  let droppedNoStop = 0;
  for (const arrival of Array.isArray(arrivals) ? arrivals : []) {
    const vehicleId = nonEmptyString(arrival?.vehicleId);
    const naptanId = nonEmptyString(arrival?.naptanId);
    const timeToStation = Number(arrival?.timeToStation);
    if (!vehicleId || !naptanId || !Number.isFinite(timeToStation)) continue;
    if (timeToStation < 0 || timeToStation > TFL_ARRIVALS_MAX_TIME_TO_STATION_S)
      continue;
    const stop = stopById?.get(naptanId);
    if (!stop) {
      unknownStops += 1;
      droppedNoStop += 1;
      continue;
    }
    const previous = soonest.get(vehicleId);
    if (previous && previous.timeToStation <= timeToStation) continue;
    const bearing = Number.parseInt(arrival?.bearing, 10);
    const stamp = Date.parse(arrival?.timestamp);
    soonest.set(vehicleId, {
      id: vehicleId,
      lat: stop.lat,
      lon: stop.lon,
      bearing: Number.isFinite(bearing) ? ((bearing % 360) + 360) % 360 : null,
      // Arrivals carry no speed: null, not a guessed 0.
      speedMps: null,
      timestamp: Number.isFinite(stamp) ? Math.floor(stamp / 1000) : null,
      routeId: nonEmptyString(arrival?.lineId),
      tripId: nonEmptyString(arrival?.tripId),
      directionId: null,
      label: null,
      stopId: naptanId,
      // i18n-ignore: GTFS-Realtime VehicleStopStatus enum, compared in policy.js, never shown as copy.
      status: 'INCOMING_AT',
      occupancy: null,
      timeToStation,
    });
  }
  const vehicles = [...soonest.values()]
    .map(({ timeToStation, ...record }) => record)
    .sort((a, b) => (a.routeId || '').localeCompare(b.routeId || ''));
  return {
    vehicles,
    total: Array.isArray(arrivals) ? arrivals.length : 0,
    unknownStops,
    droppedNoStop,
  };
}

/**
 * TfL arrivals into the snapshot shape the layer consumes. The header
 * timestamp is null — TfL gives one stamp per prediction, not per feed — so
 * `repairVehicleTimestamps` falls back to each vehicle's own stamp, then to
 * the fetch time labelled as a guess.
 * @param {object} feed Registry entry.
 * @param {object[]} arrivals Raw TfL Prediction records.
 * @param {Map<string, {lat:number, lon:number, name:string}>} stopById
 * @param {number} [now=Date.now()] Fetch time (ms epoch).
 * @returns {{ feedId: string, name: string, fetchedAt: number, feedTimestamp: null,
 *   version: null, entityCount: number, truncated: boolean, count: number,
 *   vehicles: object[], source: string, unknownStops: number, droppedNoStop: number }}
 */
export function buildTflSnapshot(feed, arrivals, stopById, now = Date.now()) {
  const normalized = normalizeTflArrivals(
    arrivals,
    stopById,
    Math.floor(now / 1000),
  );
  return {
    feedId: feed.id,
    name: feed.name,
    fetchedAt: now,
    feedTimestamp: null,
    version: null,
    entityCount: normalized.total,
    truncated: false,
    count: normalized.vehicles.length,
    vehicles: repairVehicleTimestamps(
      normalized.vehicles,
      null,
      Math.floor(now / 1000),
    ),
    source: 'tfl-arrivals',
    unknownStops: normalized.unknownStops,
    droppedNoStop: normalized.droppedNoStop,
  };
}

/**
 * One Transitland GeoJSON feature into a vehicle record, or null. Property
 * names are read snake_case first (Transitland's GeoJSON convention) with
 * camelCase fallbacks, because the exact casing is fixture-verified, not
 * live-verified (live calls need the key). A feature without coordinates or
 * without a vehicle id is dropped, never placed at 0,0.
 * @param {object} feature GeoJSON Feature.
 * @param {number} nowS Fetch time (epoch seconds).
 * @returns {object|null}
 */
export function normalizeTransitlandFeature(feature, nowS) {
  const coords = feature?.geometry?.coordinates;
  const lon = Number(coords?.[0]);
  const lat = Number(coords?.[1]);
  if (!isPlausibleVehiclePosition(lat, lon)) return null;
  const p = feature?.properties || {};
  const pick = (...names) => {
    for (const name of names) {
      const value = p[name];
      if (typeof value === 'string' && value) return value;
      if (typeof value === 'number' && Number.isFinite(value)) return value;
    }
    return null;
  };
  const id = pick('vehicle_id', 'vehicleId', 'id');
  if (!id) return null;
  const bearing = Number(pick('bearing'));
  const speed = Number(pick('speed'));
  let timestamp = pick('timestamp', 'observed_at', 'observedAt');
  if (typeof timestamp === 'string') {
    const parsed = Date.parse(timestamp);
    timestamp = Number.isFinite(parsed) ? Math.floor(parsed / 1000) : null;
  }
  if (!Number.isFinite(timestamp) || timestamp <= 0) timestamp = null;
  const directionId = Number(pick('direction_id', 'directionId'));
  return {
    id: String(id),
    lat: Number(lat.toFixed(6)),
    lon: Number(lon.toFixed(6)),
    bearing: Number.isFinite(bearing) ? ((bearing % 360) + 360) % 360 : null,
    speedMps: Number.isFinite(speed) && speed >= 0 ? speed : null,
    timestamp,
    routeId: pick('route_id', 'routeId')
      ? String(pick('route_id', 'routeId'))
      : null,
    tripId: pick('trip_id', 'tripId') ? String(pick('trip_id', 'tripId')) : null,
    directionId: Number.isInteger(directionId) ? directionId : null,
    label: pick('vehicle_label', 'label') ? String(pick('vehicle_label', 'label')) : null,
    stopId: pick('stop_id', 'stopId') ? String(pick('stop_id', 'stopId')) : null,
    status: null,
    occupancy: null,
  };
}

/**
 * Transitland vehicle_positions GeoJSON into the snapshot shape the layer
 * consumes. Duplicate vehicle ids keep the newest timestamp, the same rule
 * the protobuf decoder applies.
 * @param {object} feed Registry entry.
 * @param {object} geojson FeatureCollection from vehicle_positions.
 * @param {number} [now=Date.now()] Fetch time (ms epoch).
 * @returns {{ feedId: string, name: string, fetchedAt: number, feedTimestamp: null,
 *   version: null, entityCount: number, truncated: boolean, count: number,
 *   vehicles: object[], source: string }}
 */
export function buildTransitlandSnapshot(feed, geojson, now = Date.now()) {
  const features = Array.isArray(geojson?.features) ? geojson.features : [];
  const byId = new Map();
  for (const feature of features) {
    const record = normalizeTransitlandFeature(
      feature,
      Math.floor(now / 1000),
    );
    if (!record) continue;
    const existing = byId.get(record.id);
    if (!existing || (record.timestamp ?? 0) >= (existing.timestamp ?? 0)) {
      byId.set(record.id, record);
    }
  }
  const vehicles = [...byId.values()];
  return {
    feedId: feed.id,
    name: feed.name,
    fetchedAt: now,
    feedTimestamp: null,
    version: null,
    entityCount: features.length,
    truncated: false,
    count: vehicles.length,
    vehicles: repairVehicleTimestamps(
      vehicles,
      null,
      Math.floor(now / 1000),
    ),
    source: 'transitland',
  };
}

/**
 * TfL line statuses into the Tube panel's rows: one per line, worst status
 * first (a line with a part-closure reads above a Good Service line), then
 * by name. `reason` carries TfL's own disruption text when there is one.
 * @param {object[]} lines Raw TfL Line records.
 * @param {number} [now=Date.now()] Fetch time (ms epoch).
 * @returns {{ fetchedAt: number, lines: object[] }}
 */
export function normalizeTflTubeStatus(lines, now = Date.now()) {
  const rows = (Array.isArray(lines) ? lines : []).map((line) => {
    const status = Array.isArray(line?.lineStatuses)
      ? line.lineStatuses[0]
      : null;
    return {
      id: nonEmptyString(line?.id) || '',
      name: nonEmptyString(line?.name) || nonEmptyString(line?.id) || '',
      mode: nonEmptyString(line?.modeName) || '',
      status:
        nonEmptyString(status?.statusSeverityDescription) || msg('Unknown'),
      severity: Number.isFinite(status?.statusSeverity)
        ? status.statusSeverity
        : -1,
      reason: nonEmptyString(status?.reason) || null,
    };
  });
  rows.sort(
    (a, b) => a.severity - b.severity || a.name.localeCompare(b.name),
  );
  return { fetchedAt: now, lines: rows };
}

/**
 * TfL stop arrivals into the departures board: soonest first, capped.
 * @param {object[]} arrivals Raw TfL Prediction records for one stop.
 * @param {number} [now=Date.now()] Fetch time (ms epoch).
 * @returns {{ fetchedAt: number, departures: object[] }}
 */
export function normalizeTflDepartures(arrivals, now = Date.now()) {
  const rows = (Array.isArray(arrivals) ? arrivals : [])
    .filter((a) => Number.isFinite(Number(a?.timeToStation)))
    .sort((a, b) => a.timeToStation - b.timeToStation)
    .slice(0, TRANSIT_DEPARTURES_LIMIT)
    .map((a) => ({
      lineId: nonEmptyString(a?.lineId) || '',
      lineName: nonEmptyString(a?.lineName) || nonEmptyString(a?.lineId) || '',
      destination: nonEmptyString(a?.destinationName) || '',
      towards: nonEmptyString(a?.towards) || '',
      expectedArrival: nonEmptyString(a?.expectedArrival) || null,
      timeToStation: Number(a.timeToStation),
      vehicleId: nonEmptyString(a?.vehicleId) || null,
      mode: nonEmptyString(a?.modeName) || '',
      realtime: true,
    }));
  return { fetchedAt: now, departures: rows };
}

/**
 * Transitland stop departures into the same board shape. The v2 departures
 * endpoint returns departures with a trip (route Onestop ID, headsign) and
 * scheduled/estimated times; the normalizer reads those fields with
 * fallbacks and sorts by the estimated time when one exists.
 *
 * PROVISIONAL: the field nesting is fixture-shaped from Transitland's own
 * documentation ("each departure includes its route, trip, headsign,
 * scheduled and estimated times"), not live-verified — live calls need the
 * Transitland key. A departure the normalizer cannot read is dropped, never
 * rendered as a guessed time.
 * @param {object} json Raw departures response.
 * @param {number} [now=Date.now()] Fetch time (ms epoch).
 * @returns {{ fetchedAt: number, departures: object[] }}
 */
export function normalizeTransitlandDepartures(json, now = Date.now()) {
  const list = Array.isArray(json?.departures) ? json.departures : [];
  const rows = [];
  for (const dep of list) {
    const trip = dep?.trip || {};
    const arrival = dep?.arrival || {};
    const departure = dep?.departure || {};
    const estimated =
      arrival.estimated || departure.estimated || dep?.estimated || null;
    const scheduled =
      arrival.scheduled || departure.scheduled || dep?.scheduled || null;
    const when = estimated || scheduled;
    if (!when) continue;
    const whenMs = Date.parse(when);
    if (!Number.isFinite(whenMs)) continue;
    const routeOnestop = trip.route_onestop_id || trip.route_id || '';
    rows.push({
      lineId: String(routeOnestop).split(':').pop() || '',
      lineName: String(trip.route_short_name || routeOnestop || ''),
      destination: trip.trip_headsign || trip.headsign || '',
      towards: '',
      expectedArrival: new Date(whenMs).toISOString(),
      timeToStation: Math.max(0, Math.round((whenMs - now) / 1000)),
      vehicleId: null,
      mode: '',
      realtime: dep?.realtime === true || Boolean(estimated),
    });
  }
  rows.sort((a, b) => a.timeToStation - b.timeToStation);
  return { fetchedAt: now, departures: rows.slice(0, TRANSIT_DEPARTURES_LIMIT) };
}

/**
 * Transitland stops GeoJSON into the panel's stop list: Onestop ID, name,
 * coordinates. Properties are read snake_case first with camelCase fallbacks,
 * the same convention as the vehicle normalizer.
 * @param {object} geojson FeatureCollection from the stops endpoint.
 * @returns {{ id: string, name: string, lat: number, lon: number }[]}
 */
export function normalizeTransitlandStops(geojson) {
  const rows = [];
  for (const feature of Array.isArray(geojson?.features)
    ? geojson.features
    : []) {
    const coords = feature?.geometry?.coordinates;
    const lon = Number(coords?.[0]);
    const lat = Number(coords?.[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const p = feature?.properties || {};
    const id =
      p.onestop_id || p.stop_onestop_id || p.onestopId || p.stop_id || null;
    if (!id) continue;
    rows.push({
      id: String(id),
      name: p.stop_name || p.name || String(id),
      lat: Number(lat.toFixed(6)),
      lon: Number(lon.toFixed(6)),
    });
  }
  return rows;
}

/**
 * Response headers for a snapshot. `X-GEV-Cache` mirrors the other proxies
 * (HIT / MISS / INFLIGHT / STALE-ERROR) so the layer can surface staleness.
 * @param {'HIT'|'MISS'|'INFLIGHT'|'STALE-ERROR'} cacheState
 * @param {string} [upstreamHost]
 * @returns {Record<string, string>}
 */
export function transitResponseHeaders(
  cacheState,
  upstreamHost = '',
  contactedAt = null,
) {
  return {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control':
      cacheState === 'STALE-ERROR'
        ? 'no-store'
        : `public, max-age=${Math.floor(TRANSIT_PROXY_TTL_MS / 1000)}`,
    'X-GEV-Cache': cacheState,
    ...(upstreamHost ? { 'X-Transit-Upstream': upstreamHost } : {}),
    // When the operator last ANSWERED, which is not when the body was fetched.
    // A feed whose file has not changed answers 304 forever, and the body we
    // keep serving carries its original fetch time; without this the browser
    // would read a healthy revalidated feed as one that had gone silent.
    ...(Number.isFinite(contactedAt)
      ? { 'X-Transit-Contact': String(Math.floor(contactedAt)) }
      : {}),
  };
}
