import {
  WIKIDATA_SPARQL_ENDPOINT,
  buildWikidataBasesQuery,
  normalizeWikidataBases,
} from '../../src/data/wikidataInstallations.js';
import {
  coalesceProxyRequest,
  readResponseJsonCapped,
} from './common/http.js';

/**
 * Wikidata SPARQL proxy for mapped military installations (tab-audit item 17).
 * Keyless, free. The bundled OSM names carry no base type or country; this
 * endpoint supplies both for the viewport so the panel can filter by type
 * (airbase / naval / army) and show the country on a base.
 *
 * Query shape (verified live 2026-12-09): direct instances of five base
 * classes (military base, air base, naval base, barracks, army base) with
 * coordinates inside the bbox + optional country. Do NOT use a transitive
 * P31/P279* closure: the obvious class Q4989906 is "monument", and the
 * closure returns tombstones and takes ~47 s. See
 * src/data/wikidataInstallations.js.
 *
 * Routes:
 *   GET /api/installations/wikidata?south&west&north&east
 *     → {bases, count, fetchedAt, stale, source:'Wikidata SPARQL'}
 *   A bbox wider than 10° in either span is rejected (400 invalid_box) —
 *   the layer only asks for viewport boxes; wide views use bundled names.
 *
 * Cache: 1 h in memory per quantized bbox, single-flight refresh,
 * serve-stale-on-failure. SPARQL answers a viewport in ~3.5 s live.
 *
 * @returns {import('vite').Plugin}
 */
export function installationsWikidataProxy({
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  const TTL_MS = 60 * 60_000;
  const MAX_RESPONSE_BYTES = 4 * 1024 * 1024;
  const UPSTREAM_TIMEOUT_MS = 25_000;
  const CACHE_MAX = 64;
  /** @type {Map<string, {at:number, value:object}>} */
  const cache = new Map();
  /** @type {Map<string, object>} */
  const inFlight = new Map();

  function parseBox(url) {
    const params = new URL(url, 'http://localhost').searchParams;
    const box = {
      south: Number(params.get('south')),
      west: Number(params.get('west')),
      north: Number(params.get('north')),
      east: Number(params.get('east')),
    };
    if (
      ![box.south, box.west, box.north, box.east].every(Number.isFinite) ||
      box.south < -90 ||
      box.north > 90 ||
      box.west < -180 ||
      box.east > 180 ||
      box.north <= box.south ||
      box.east <= box.west ||
      box.north - box.south > 10 ||
      box.east - box.west > 10
    )
      return null;
    return box;
  }

  function cacheKey(box) {
    return [box.south, box.west, box.north, box.east]
      .map((value) => value.toFixed(2))
      .join(',');
  }

  async function refresh(box) {
    const url = `${WIKIDATA_SPARQL_ENDPOINT}?${new URLSearchParams({
      query: buildWikidataBasesQuery(box),
      format: 'json',
    })}`;
    const signal = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
    const response = await fetchImpl(url, {
      signal,
      headers: {
        Accept: 'application/sparql-results+json',
        'User-Agent': 'ShamzEye/1.0 (shamz-eye; contact: shamz-eye)',
      },
    });
    if (!response.ok)
      throw new Error(`Wikidata SPARQL HTTP ${response.status}`);
    const payload = await readResponseJsonCapped(
      response,
      MAX_RESPONSE_BYTES,
      signal,
    );
    const bases = normalizeWikidataBases(payload?.results?.bindings);
    return {
      bases,
      count: bases.length,
      fetchedAt: new Date().toISOString(),
      stale: false,
      source: 'Wikidata SPARQL',
    };
  }

  async function acquire(box) {
    const key = cacheKey(box);
    const previous = cache.get(key);
    if (previous && Date.now() - previous.at < TTL_MS)
      return { value: previous.value, stale: false };
    try {
      const { promise } = coalesceProxyRequest(inFlight, key, async () => {
        const value = await refresh(box);
        cache.delete(key);
        cache.set(key, { at: Date.now(), value });
        while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
        return value;
      });
      const value = await promise;
      return { value, stale: false };
    } catch (error) {
      if (previous) return { value: { ...previous.value, stale: true }, stale: true };
      throw error;
    }
  }

  async function handler(req, res) {
    const json = (status, value) => {
      if (res.destroyed) return;
      res.writeHead(status, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
        ...(status === 405 ? { Allow: 'GET' } : {}),
      });
      res.end(JSON.stringify(value));
    };
    if (req.method !== 'GET')
      return json(405, { error: 'method_not_allowed' });
    const path = (req.url || '/').split('?')[0];
    if (path !== '/' && path !== '')
      return json(404, { error: 'unknown_route' });
    const box = parseBox(req.url || '/');
    if (!box) return json(400, { error: 'invalid_box' });
    try {
      const { value, stale } = await acquire(box);
      json(200, stale ? { ...value, stale: true } : value);
    } catch {
      json(502, { error: 'wikidata_unavailable' });
    }
  }

  return {
    name: 'installations-wikidata',
    configureServer({ middlewares }) {
      middlewares.use('/api/installations/wikidata', handler);
    },
    configurePreviewServer({ middlewares }) {
      middlewares.use('/api/installations/wikidata', handler);
    },
  };
}
