import { readResponseTextCapped } from './common/http.js';

const STATUS_URL = 'https://www.nhc.noaa.gov/CurrentStorms.json';
const GIS =
  'https://mapservices.weather.noaa.gov/tropical/rest/services/tropical/NHC_tropical_weather_summary/MapServer';
const HOUR = 3600_000;
// Data, not UI copy: src/layers/cyclones/index.js keeps the same English in
// msg() and translates it when shown (likewise 'Cyclone data unavailable').
const COVERAGE =
  'Atlantic and eastern/central North Pacific; not worldwide cyclone coverage.';
const LAYERS = [
  { id: 5, cap: 512 * 1024, count: 500, kind: 'points' },
  { id: 6, cap: 512 * 1024, count: 32, kind: 'track' },
  { id: 7, cap: 2 * 1024 * 1024, count: 32, kind: 'cone' },
];
// JTWC warnings are NOT fetchable from metoc.navy.mil on this network
// (CloudFront 403 on /jtwc/products/ and /jtwc/jtwc.html; the NDBC RSS
// mirror at metoc.ndbc.noaa.gov answers with an empty reply). The same
// warnings — the WMO GTS distribution of JTWC's own text products — are
// served by the NWS Telecommunication Gateway (TGFTP), verified live
// 2026-12-07: the wt/ directory lists every current PGTW bulletin with its
// issue time, and the bulletin text carries position, movement, winds,
// pressure and the 12–120 h forecast positions. Formation alerts (21–24
// series) and prognostic reasoning (51–54) are not warnings and are never
// fetched; a final warning is not an active cyclone and is skipped.
const TGFTP_BASE = 'https://tgftp.nws.noaa.gov/data/raw/wt/';
const JTWC_LISTING_CAP = 512 * 1024;
const JTWC_BULLETIN_CAP = 64 * 1024;
const JTWC_RECENCY_MS = 36 * HOUR;
const JTWC_COVERAGE =
  'Western Pacific, Indian Ocean and Southern Hemisphere; JTWC warnings, no uncertainty cone.';
const JTWC_WARNING_PREFIXES = ['wtpn', 'wtio', 'wtps', 'wtxs'];
const JTWC_WARNING_NUMBERS = ['31', '32', '33', '34', '35'];
const JTWC_FIXED_CANDIDATES = JTWC_WARNING_PREFIXES.flatMap((prefix) =>
  JTWC_WARNING_NUMBERS.map((number) => `${prefix}${number}.pgtw..txt`),
);
const JTWC_FORECAST_TAUS = new Set([12, 24, 36, 48, 60, 72, 96, 120]);
// JTWC designator letter -> ATCF basin code (S and P share one SH sequence:
// 05S BERTRAND is followed by 06P XAVIER, so both map to SH).
const JTWC_LETTER_BASIN = Object.freeze({
  W: 'WP',
  A: 'IO',
  B: 'IO',
  S: 'SH',
  P: 'SH',
});
const JTWC_PREFIX_LETTERS = Object.freeze({
  wtpn: ['W'],
  wtio: ['A', 'B'],
  wtps: ['P'],
  wtxs: ['S'],
});

function invalid() {
  return new Error('invalid_cyclone_data');
}
function text(value, max = 80) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > max ||
    /[\u0000-\u001f<>]/.test(value)
  )
    throw invalid();
  return value.trim();
}
function advisory(value) {
  if (typeof value !== 'string' || !/^\d{1,3}[A-Z]?$/i.test(value))
    throw invalid();
  return value.replace(/^0+(?=\d)/, '').toUpperCase();
}
function number(value, min, max) {
  if (
    value === null ||
    value === undefined ||
    value === '' ||
    !['string', 'number'].includes(typeof value)
  )
    return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}
// CurrentStorms.json reports movementSpeed in miles per hour (intensity is in
// knots); convert so `speedKt` means what it says.
function knotsFromMph(mph) {
  return mph === null ? null : Math.round(mph * 0.868976);
}
// NHC stamps an advisory with its nominal time (e.g. 03:00Z) and publishes it
// up to about half an hour before; allow that, but not a clock far ahead.
const EARLY_ADVISORY_MS = 90 * 60_000;
function iso(value, now) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(value)
  )
    throw invalid();
  const n = Date.parse(value);
  if (
    !Number.isFinite(n) ||
    n > now + EARLY_ADVISORY_MS ||
    now - n > 12 * HOUR ||
    new Date(n).toISOString().replace('.000Z', 'Z') !==
      value.replace('.000Z', 'Z')
  )
    throw invalid();
  return new Date(n).toISOString();
}
function position(coordinates) {
  if (
    !Array.isArray(coordinates) ||
    coordinates.length !== 2 ||
    !coordinates.every((n) => typeof n === 'number' && Number.isFinite(n)) ||
    Math.abs(coordinates[0]) > 180 ||
    Math.abs(coordinates[1]) > 90
  )
    throw invalid();
  return { longitude: coordinates[0], latitude: coordinates[1] };
}
function officialLink(value) {
  if (typeof value !== 'string' || value.length > 256) return null;
  try {
    const url = new URL(value);
    return url.origin === 'https://www.nhc.noaa.gov' &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      /^\/text\/[A-Z0-9]+\.shtml$/.test(url.pathname)
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export function parseCycloneStatus(payload, now = Date.now()) {
  if (!Array.isArray(payload?.activeStorms) || payload.activeStorms.length > 32)
    throw invalid();
  const seen = new Set();
  return payload.activeStorms.map((raw) => {
    if (
      typeof raw?.id !== 'string' ||
      !/^(?:al|ep|cp)\d{6}$/.test(raw.id) ||
      seen.has(raw.id)
    )
      throw invalid();
    seen.add(raw.id);
    const forecast = raw.forecastAdvisory;
    const issuedAt = iso(forecast?.issuance, now);
    const advisoryNumber = advisory(forecast?.advNum);
    const positionAt = iso(raw.lastUpdate, now);
    return {
      id: raw.id,
      name: text(raw.name),
      classification: text(raw.classification, 16),
      basin: raw.id.slice(0, 2).toUpperCase(),
      position: position([raw.longitudeNumeric, raw.latitudeNumeric]),
      positionAt,
      advisoryNumber,
      issuedAt,
      windKt: number(raw.intensity, 0, 300),
      pressureHpa: number(raw.pressure, 800, 1100),
      movement: {
        directionDegrees: number(raw.movementDir, 0, 360),
        speedKt: knotsFromMph(number(raw.movementSpeed, 0, 200)),
      },
      advisoryUrl: officialLink(forecast.url),
      outlookUrl: raw.id.startsWith('al')
        ? 'https://www.nhc.noaa.gov/gtwo.php?basin=atlc&fdays=7'
        : raw.id.startsWith('cp')
          ? 'https://www.nhc.noaa.gov/gtwo.php?basin=cpac&fdays=7'
          : 'https://www.nhc.noaa.gov/gtwo.php?basin=epac&fdays=7',
      geometryStatus: 'pending',
      geometryAdvisoryNumber: null,
      forecastPoints: [],
      track: null,
      cone: null,
    };
  });
}

function geometry(raw, kind, budget) {
  const types =
    kind === 'points'
      ? ['Point']
      : kind === 'track'
        ? ['LineString', 'MultiLineString']
        : ['Polygon', 'MultiPolygon'];
  if (!types.includes(raw?.type)) throw invalid();
  const point = (value) => {
    position(value);
    if (++budget.count > 25_000) throw invalid();
    return [...value];
  };
  const line = (value, ring = false) => {
    if (
      !Array.isArray(value) ||
      value.length < (ring ? 4 : 2) ||
      value.length > 10_000
    )
      throw invalid();
    const result = value.map(point);
    if (
      ring &&
      (result[0][0] !== result.at(-1)[0] || result[0][1] !== result.at(-1)[1])
    )
      throw invalid();
    return result;
  };
  const list = (value, read) => {
    if (!Array.isArray(value) || !value.length || value.length > 128)
      throw invalid();
    return value.map(read);
  };
  const polygon = (value) => list(value, (ring) => line(ring, true));
  const coordinates =
    raw.type === 'Point'
      ? point(raw.coordinates)
      : raw.type === 'LineString'
        ? line(raw.coordinates)
        : raw.type === 'MultiLineString'
          ? list(raw.coordinates, (part) => line(part))
          : raw.type === 'Polygon'
            ? polygon(raw.coordinates)
            : list(raw.coordinates, polygon);
  return { type: raw.type, coordinates };
}

/** Never relabel earlier GIS geometry with the newer status advisory. */
export function attachCycloneGeometry(storms, collections) {
  const budget = { count: 0 };
  const parsed = LAYERS.map((spec, index) => {
    const payload = collections[index];
    if (
      payload?.type !== 'FeatureCollection' ||
      payload.exceededTransferLimit ||
      !Array.isArray(payload.features) ||
      payload.features.length > spec.count
    )
      throw invalid();
    return payload.features.map((feature) => {
      if (feature?.type !== 'Feature') throw invalid();
      const p = feature.properties;
      const source =
        typeof p?.idp_source === 'string' &&
        p.idp_source.match(
          /^((?:al|ep|cp)\d{6})-(\d{1,3}[a-z]?)_5day_(pts|lin|pgn)$/i,
        );
      if (!source || source[3].toLowerCase() !== ['pts', 'lin', 'pgn'][index])
        throw invalid();
      const adv = advisory(p.advisnum);
      if (adv !== advisory(source[2])) throw invalid();
      return {
        id: source[1].toLowerCase(),
        advisoryNumber: adv,
        geometry: geometry(feature.geometry, spec.kind, budget),
        tauHours: number(p.tau, 0, 168),
        windKt: number(p.maxwind, 0, 300),
        gustKt: number(p.gust, 0, 350),
      };
    });
  });
  return storms.map((storm) => {
    const groups = parsed.map((items) =>
      items.filter(
        (item) =>
          item.id === storm.id && item.advisoryNumber === storm.advisoryNumber,
      ),
    );
    if (groups[1].length > 1 || groups[2].length > 1) throw invalid();
    if (!groups[0].length || groups[1].length !== 1 || groups[2].length !== 1)
      return storm;
    const taus = new Set();
    const forecastPoints = groups[0]
      .map((item) => {
        if (item.tauHours === null || taus.has(item.tauHours)) throw invalid();
        taus.add(item.tauHours);
        return {
          position: position(item.geometry.coordinates),
          tauHours: item.tauHours,
          windKt: item.windKt,
          gustKt: item.gustKt,
        };
      })
      .sort((a, b) => a.tauHours - b.tauHours);
    return {
      ...storm,
      geometryStatus: 'current',
      geometryAdvisoryNumber: storm.advisoryNumber,
      forecastPoints,
      track: groups[1][0].geometry,
      cone: groups[2][0].geometry,
    };
  });
}

const JTWC_MONTHS = Object.freeze({
  Jan: 0,
  Feb: 1,
  Mar: 2,
  Apr: 3,
  May: 4,
  Jun: 5,
  Jul: 6,
  Aug: 7,
  Sep: 8,
  Oct: 9,
  Nov: 10,
  Dec: 11,
});

/** TGFTP Apache autoindex rows: warning-bulletin file + last-issue time. */
export function parseJtwcListing(value) {
  if (typeof value !== 'string') throw invalid();
  const rows = [];
  const pattern =
    /<a href="((?:wtpn|wtio|wtps|wtxs)(?:3[1-9])\.pgtw\.\.txt)">[^<]*<\/a><\/td><td align="right">(\d{2})-([A-Za-z]{3})-(\d{4}) (\d{2}):(\d{2})/g;
  for (const match of value.matchAll(pattern)) {
    const month = JTWC_MONTHS[match[3]];
    if (month === undefined) continue;
    const modifiedAt = Date.UTC(
      Number(match[4]),
      month,
      Number(match[2]),
      Number(match[5]),
      Number(match[6]),
    );
    if (!Number.isFinite(modifiedAt)) continue;
    rows.push({ name: match[1], modifiedAt });
  }
  return rows;
}

/** A bulletin stamps day + UTC time only; the month is the current one unless that would put it ahead of the clock. */
function resolveBulletinTime(day, hour, minute, now) {
  const base = new Date(now);
  let candidate = Date.UTC(
    base.getUTCFullYear(),
    base.getUTCMonth(),
    day,
    hour,
    minute,
  );
  if (candidate > now + EARLY_ADVISORY_MS)
    candidate = Date.UTC(
      base.getUTCFullYear(),
      base.getUTCMonth() - 1,
      day,
      hour,
      minute,
    );
  return candidate;
}

/** A forecast valid time rolls to the next month when it falls before the warning position. */
function resolveForecastTime(day, hour, minute, positionAt) {
  const base = new Date(positionAt);
  let candidate = Date.UTC(
    base.getUTCFullYear(),
    base.getUTCMonth(),
    day,
    hour,
    minute,
  );
  if (candidate < positionAt - HOUR)
    candidate = Date.UTC(
      base.getUTCFullYear(),
      base.getUTCMonth() + 1,
      day,
      hour,
      minute,
    );
  return candidate;
}

function jtwcPosition(latValue, latHemi, lonValue, lonHemi) {
  const latitude = Number(latValue) * (latHemi === 'S' ? -1 : 1);
  const longitude = Number(lonValue) * (lonHemi === 'W' ? -1 : 1);
  if (
    !Number.isFinite(latitude) ||
    Math.abs(latitude) > 90 ||
    !Number.isFinite(longitude) ||
    Math.abs(longitude) > 180
  )
    throw invalid();
  return { longitude, latitude };
}

function jtwcClassification(basin, windKt) {
  if (windKt >= 64) return basin === 'WP' ? 'TY' : 'TC';
  if (windKt >= 34) return 'TS';
  return 'TD';
}

/**
 * One JTWC numbered tropical cyclone warning (TGFTP mirror of the JTWC text
 * product). Formation alerts, prognostic reasoning and final warnings are
 * not active cyclones and are rejected, never reported as empty. JTWC
 * warnings carry forecast positions but no uncertainty cone, so the storm
 * keeps geometryStatus 'track' with a track built from the warning and
 * forecast positions and cone null.
 */
export function parseJtwcWarning(value, now = Date.now()) {
  if (typeof value !== 'string' || !value || value.length > JTWC_BULLETIN_CAP)
    throw invalid();
  if (/THIS IS THE FINAL WARNING/.test(value)) throw invalid();
  const lines = value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  const header = /^([A-Za-z]{4})(3[1-9]) PGTW (\d{2})(\d{2})(\d{2})$/.exec(
    lines[0] || '',
  );
  if (!header) throw invalid();
  const prefix = header[1].toLowerCase();
  const bulletinNumber = header[2];
  const issuedAt = resolveBulletinTime(
    Number(header[3]),
    Number(header[4]),
    Number(header[5]),
    now,
  );
  if (
    !Number.isFinite(issuedAt) ||
    issuedAt > now + EARLY_ADVISORY_MS ||
    now - issuedAt > JTWC_RECENCY_MS
  )
    throw invalid();
  const subj = lines.find((line) => line.startsWith('SUBJ/'));
  const subject =
    /^SUBJ\/TROPICAL CYCLONE (\d{2})([WABSP])(?: \(([A-Z][A-Z0-9 '.-]{0,40})\))? WARNING NR (\d{1,3})\/\/?$/.exec(
      subj || '',
    );
  if (!subject) throw invalid();
  const [, stormNumber, letter, stormName, advNum] = subject;
  if (!JTWC_PREFIX_LETTERS[prefix]?.includes(letter)) throw invalid();
  const basin = JTWC_LETTER_BASIN[letter];
  const advisoryNumber = advisory(advNum);
  const warningAt =
    /WARNING POSITION:\s*\n\s*(\d{2})(\d{2})(\d{2})Z --- NEAR (\d{1,2}\.\d)([NS]) (\d{1,3}\.\d)([EW])/.exec(
      value,
    );
  if (!warningAt) throw invalid();
  const positionAt = resolveBulletinTime(
    Number(warningAt[1]),
    Number(warningAt[2]),
    Number(warningAt[3]),
    now,
  );
  if (
    !Number.isFinite(positionAt) ||
    positionAt > now + EARLY_ADVISORY_MS ||
    now - positionAt > JTWC_RECENCY_MS
  )
    throw invalid();
  const position = jtwcPosition(
    warningAt[4],
    warningAt[5],
    warningAt[6],
    warningAt[7],
  );
  const movementMatch =
    /MOVEMENT PAST SIX HOURS - (\d{3}) DEGREES AT (\d{1,3}) KTS/.exec(value);
  const winds = /MAX SUSTAINED WINDS - (\d+) KT, GUSTS (\d+) KT/.exec(value);
  if (!winds) throw invalid();
  const windKt = number(winds[1], 0, 300);
  if (windKt === null) throw invalid();
  const pressureMatch =
    /MINIMUM CENTRAL PRESSURE AT \d{6}Z IS (\d{3,4}) MB/.exec(value);
  const pressureHpa = pressureMatch
    ? number(pressureMatch[1], 800, 1100)
    : null;
  const forecastPattern =
    /(\d+) HRS, VALID AT:\s*\n\s*(\d{2})(\d{2})(\d{2})Z --- (\d{1,2}\.\d)([NS]) (\d{1,3}\.\d)([EW])\s*\n\s*MAX SUSTAINED WINDS - (\d+) KT, GUSTS (\d+) KT/g;
  const forecastPoints = [];
  const taus = new Set();
  for (const match of value.matchAll(forecastPattern)) {
    const tauHours = Number(match[1]);
    if (!JTWC_FORECAST_TAUS.has(tauHours) || taus.has(tauHours))
      throw invalid();
    taus.add(tauHours);
    const validAt = resolveForecastTime(
      Number(match[2]),
      Number(match[3]),
      Number(match[4]),
      positionAt,
    );
    if (validAt !== positionAt + tauHours * 3600_000) throw invalid();
    const pointWind = number(match[9], 0, 300);
    const pointGust = number(match[10], 0, 350);
    if (pointWind === null || pointGust === null) throw invalid();
    forecastPoints.push({
      position: jtwcPosition(match[5], match[6], match[7], match[8]),
      tauHours,
      windKt: pointWind,
      gustKt: pointGust,
    });
  }
  if (!forecastPoints.length) throw invalid();
  forecastPoints.sort((a, b) => a.tauHours - b.tauHours);
  const year = new Date(issuedAt).getUTCFullYear();
  return {
    id: `${basin.toLowerCase()}${stormNumber}${year}`,
    name: stormName || `${stormNumber}${letter}`,
    classification: jtwcClassification(basin, windKt),
    basin,
    position,
    positionAt: new Date(positionAt).toISOString(),
    advisoryNumber,
    issuedAt: new Date(issuedAt).toISOString(),
    windKt,
    pressureHpa,
    movement: {
      directionDegrees: movementMatch
        ? number(movementMatch[1], 0, 360)
        : null,
      speedKt: movementMatch ? number(movementMatch[2], 0, 200) : null,
    },
    advisoryUrl: `${TGFTP_BASE}${prefix}${bulletinNumber}.pgtw..txt`,
    outlookUrl: null,
    geometryStatus: 'track',
    geometryAdvisoryNumber: advisoryNumber,
    forecastPoints,
    track: {
      type: 'LineString',
      coordinates: [
        [position.longitude, position.latitude],
        ...forecastPoints.map((point) => [
          point.position.longitude,
          point.position.latitude,
        ]),
      ],
    },
    cone: null,
  };
}

/** Fixed official endpoints; one shared bounded refresh, no user destinations. */
export function cycloneProxy({
  fetchImpl = fetch,
  now = () => Date.now(),
  timeoutMs = 12_000,
} = {}) {
  // One cache/refresh per source: NHC and JTWC refresh independently, so a
  // slow JTWC listing never blocks the NHC status (and vice versa).
  const states = {
    nhc: { cache: null, operation: null, attemptedAt: -Infinity },
    jtwc: { cache: null, operation: null, attemptedAt: -Infinity },
  };
  async function upstream(url, cap, signal) {
    signal.throwIfAborted();
    const response = await fetchImpl(url, {
      signal,
      redirect: 'error',
      headers: {
        Accept: 'application/geo+json,application/json',
        'User-Agent': 'Gods Eye View (public NOAA weather context)',
      },
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('cyclone_upstream_unavailable');
    }
    const result = JSON.parse(
      await readResponseTextCapped(response, cap, signal),
    );
    signal.throwIfAborted();
    return result;
  }
  async function upstreamText(url, cap, signal) {
    signal.throwIfAborted();
    const response = await fetchImpl(url, {
      signal,
      redirect: 'error',
      headers: {
        Accept: 'text/plain',
        'User-Agent': 'Gods Eye View (public NOAA weather context)',
      },
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('cyclone_upstream_unavailable');
    }
    const result = await readResponseTextCapped(response, cap, signal);
    signal.throwIfAborted();
    return result;
  }
  /** JTWC refresh: listing first (recency filter), fixed candidate list when the listing is unusable. */
  async function refreshJtwc(signal) {
    let names = [];
    try {
      const listing = await upstreamText(TGFTP_BASE, JTWC_LISTING_CAP, signal);
      names = parseJtwcListing(listing)
        .filter(
          (row) =>
            row.modifiedAt <= now() + EARLY_ADVISORY_MS &&
            now() - row.modifiedAt <= JTWC_RECENCY_MS,
        )
        .map((row) => row.name);
    } catch {
      names = [];
    }
    if (!names.length) names = [...JTWC_FIXED_CANDIDATES];
    const results = await Promise.allSettled(
      names.map((name) =>
        upstreamText(`${TGFTP_BASE}${name}`, JTWC_BULLETIN_CAP, signal),
      ),
    );
    let fetched = 0;
    const storms = [];
    for (const result of results) {
      if (result.status !== 'fulfilled') continue;
      fetched++;
      try {
        storms.push(parseJtwcWarning(result.value, now()));
      } catch {
        // Final warnings, formation alerts filed under a warning name, and
        // malformed bulletins are not active cyclones; skip, never report.
      }
    }
    // No bulletin at all is an upstream failure, not an empty ocean.
    if (!fetched) throw new Error('cyclone_upstream_unavailable');
    storms.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    if (storms.length > 32) throw invalid();
    return storms;
  }
  async function refresh(source, signal) {
    if (source === 'jtwc') {
      const storms = await refreshJtwc(signal);
      signal.throwIfAborted();
      states.jtwc.cache = { storms, fetchedAt: now() };
      return states.jtwc.cache;
    }
    let storms = parseCycloneStatus(
      await upstream(STATUS_URL, 128 * 1024, signal),
      now(),
    );
    if (storms.length) {
      try {
        const results = await Promise.allSettled(
          LAYERS.map(async (spec) => {
            const url = new URL(`${GIS}/${spec.id}/query`);
            url.search = new URLSearchParams({
              where: '1=1',
              outFields:
                spec.kind === 'points'
                  ? 'idp_source,advisnum,tau,maxwind,gust'
                  : 'idp_source,advisnum',
              outSR: '4326',
              resultRecordCount: String(spec.count),
              geometryPrecision: '4',
              f: 'geojson',
            }).toString();
            return upstream(url.href, spec.cap, signal);
          }),
        );
        if (results.some((result) => result.status === 'rejected'))
          throw invalid();
        storms = attachCycloneGeometry(
          storms,
          results.map((result) => result.value),
        );
      } catch {
        storms = storms.map((storm) => ({
          ...storm,
          geometryStatus: 'unavailable',
        }));
      }
    }
    signal.throwIfAborted();
    states.nhc.cache = { storms, fetchedAt: now() };
    return states.nhc.cache;
  }
  async function acquire(source, signal) {
    signal.throwIfAborted();
    const state = states[source];
    if (state.cache && now() - state.cache.fetchedAt < 300_000)
      return state.cache;
    if (state.operation?.controller.signal.aborted) state.operation = null;
    if (!state.operation) {
      if (now() - state.attemptedAt < 60_000)
        throw new Error('cyclone_retry_later');
      state.attemptedAt = now();
      const controller = new AbortController();
      const owned = { controller, waiters: 0 };
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      owned.promise = refresh(source, controller.signal).finally(() => {
        clearTimeout(timer);
        if (state.operation === owned) state.operation = null;
      });
      state.operation = owned;
    }
    const owned = state.operation;
    if (owned.waiters >= 32)
      throw Object.assign(new Error('cyclone_busy'), { status: 429 });
    owned.waiters++;
    let abort;
    const cancelled = new Promise((_, reject) => {
      abort = () => reject(signal.reason ?? new Error('cancelled'));
      signal.addEventListener('abort', abort, { once: true });
    });
    try {
      return await Promise.race([owned.promise, cancelled]);
    } finally {
      signal.removeEventListener('abort', abort);
      if (--owned.waiters === 0 && state.operation === owned) {
        owned.controller.abort();
        if (signal.aborted) state.attemptedAt = -Infinity;
      }
    }
  }
  function describe(value, stale = false, source = 'nhc') {
    const jtwc = source === 'jtwc';
    return {
      schemaVersion: 1,
      source: jtwc ? 'JTWC' : 'NOAA NHC / CPHC',
      sourceKey: source,
      attribution: jtwc
        ? 'Joint Typhoon Warning Center (JTWC) / U.S. Navy'
        : 'NOAA/NWS National Hurricane Center / Central Pacific Hurricane Center',
      coverage: jtwc ? JTWC_COVERAGE : COVERAGE,
      fetchedAt: value?.fetchedAt ?? null,
      stale: stale || !value,
      unavailable: !value,
      reason: !value
        ? 'Cyclone data unavailable'
        : stale
          ? 'Cached cyclone advisory; upstream unavailable'
          : null,
      storms: value?.storms ?? [],
    };
  }
  async function handler(req, res) {
    const controller = new AbortController();
    const close = () => controller.abort();
    res.once?.('close', close);
    const json = (status, value) => {
      if (controller.signal.aborted) return;
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        ...(status === 429 ? { 'Retry-After': '2' } : {}),
      });
      res.end(JSON.stringify(value));
    };
    try {
      if (req.method !== 'GET')
        return json(405, { error: 'method_not_allowed' });
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname !== '/' && url.pathname !== '')
        return json(400, { error: 'invalid_cyclone_query' });
      if ([...url.searchParams.keys()].some((key) => key !== 'source'))
        return json(400, { error: 'invalid_cyclone_query' });
      const source = url.searchParams.get('source') ?? 'nhc';
      if (source !== 'nhc' && source !== 'jtwc')
        return json(400, { error: 'invalid_cyclone_source' });
      try {
        json(
          200,
          describe(await acquire(source, controller.signal), false, source),
        );
      } catch (error) {
        if (error.status === 429) return json(429, { error: 'cyclone_busy' });
        const cache = states[source].cache;
        const usable =
          cache &&
          now() - cache.fetchedAt <= 12 * HOUR &&
          cache.storms.every(
            (storm) => now() - Date.parse(storm.issuedAt) <= 12 * HOUR,
          );
        json(200, describe(usable ? cache : null, true, source));
      }
    } finally {
      res.removeListener?.('close', close);
    }
  }
  return {
    name: 'cyclones',
    configureServer({ middlewares }) {
      middlewares.use('/api/cyclones', handler);
    },
    configurePreviewServer({ middlewares }) {
      middlewares.use('/api/cyclones', handler);
    },
  };
}
