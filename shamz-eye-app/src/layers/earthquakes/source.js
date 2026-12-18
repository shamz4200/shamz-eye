import {
  normalizeEarthquakeSnapshot,
  normalizeEmscSnapshot,
} from './records.js';

/** Time windows the panel offers, and the USGS summary feed behind each. */
export const EARTHQUAKE_USGS_URLS = Object.freeze({
  '24h': 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson',
  '30d': 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_month.geojson',
});
export const EARTHQUAKE_WINDOWS = Object.freeze(['24h', '30d']);
export const EARTHQUAKE_WINDOW_MS = Object.freeze({
  '24h': 24 * 60 * 60 * 1000,
  '30d': 30 * 24 * 60 * 60 * 1000,
});
/** Feeds the panel offers. USGS stays the default. */
export const EARTHQUAKE_SOURCES = Object.freeze(['usgs', 'emsc']);

/** EMSC FDSN event service (seismicportal.eu): free, keyless, CORS `*`. */
export const EMSC_FDSN_URL =
  'https://www.seismicportal.eu/fdsnws/event/1/query';
/** Newest-first, so a capped EMSC window keeps the most recent events. */
export const EARTHQUAKE_EMSC_LIMIT = 2000;

/** Milliseconds a window covers; unknown windows fall back to 24h. */
export function earthquakeWindowMs(window) {
  return EARTHQUAKE_WINDOW_MS[window] ?? EARTHQUAKE_WINDOW_MS['24h'];
}

/** Request and validate a complete USGS snapshot before it can replace displayed events. */
export function createUsgsEarthquakeSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  return {
    async getSnapshot({ signal, window = '24h', minMag = 2.5 } = {}) {
      signal?.throwIfAborted();
      const url = EARTHQUAKE_USGS_URLS[window] ?? EARTHQUAKE_USGS_URLS['24h'];
      const response = await fetchImpl(url, { signal });
      if (!response.ok) throw new Error(`USGS HTTP ${response.status}`);
      const payload = await response.json();
      signal?.throwIfAborted();
      const rows = normalizeEarthquakeSnapshot(payload, { minMag });
      if (!rows) throw new Error('Malformed USGS response');
      return rows;
    },
  };
}

/**
 * Request and validate a complete EMSC snapshot before it can replace
 * displayed events. Same row shape as the USGS source; the window is a
 * starttime/endtime pair because FDSN has no summary feeds.
 */
export function createEmscEarthquakeSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  return {
    async getSnapshot({ signal, window = '24h', minMag = 2.5 } = {}) {
      signal?.throwIfAborted();
      const end = new Date();
      const start = new Date(end.getTime() - earthquakeWindowMs(window));
      const params = new URLSearchParams({
        format: 'json',
        limit: String(EARTHQUAKE_EMSC_LIMIT),
        minmag: String(minMag),
        starttime: start.toISOString(),
        endtime: end.toISOString(),
        orderby: 'time-desc',
      });
      const response = await fetchImpl(`${EMSC_FDSN_URL}?${params}`, {
        signal,
      });
      if (!response.ok) throw new Error(`EMSC HTTP ${response.status}`);
      const payload = await response.json();
      signal?.throwIfAborted();
      const rows = normalizeEmscSnapshot(payload, { minMag });
      if (!rows) throw new Error('Malformed EMSC response');
      return rows;
    },
  };
}

/**
 * The earthquake source the app wires in: USGS by default, EMSC on request.
 * Callers that only pass `{ signal }` (the hazards tool, the standalone
 * seam) get exactly the old behaviour — USGS, trailing 24h, M2.5+.
 */
export function createEarthquakeSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  const usgs = createUsgsEarthquakeSource({ fetchImpl });
  const emsc = createEmscEarthquakeSource({ fetchImpl });
  return {
    async getSnapshot({ signal, window, minMag, source = 'usgs' } = {}) {
      if (source === 'emsc')
        return emsc.getSnapshot({ signal, window, minMag });
      return usgs.getSnapshot({ signal, window, minMag });
    },
  };
}
