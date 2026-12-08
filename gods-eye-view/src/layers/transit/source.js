import { fetchTransitHistory } from '../../sources/transitHistory.js';

/** Request transit snapshots through caller-owned transport. */
export function createTransitSource({
  fetchImpl = (...args) => fetch(...args),
} = {}) {
  return {
    /** Read the public catalog of enabled feeds. */
    async getFeeds({ signal } = {}) {
      signal?.throwIfAborted();
      const response = await fetchImpl('/api/transit/feeds', {
        signal,
        headers: { Accept: 'application/json' },
      });
      if (!response.ok)
        throw new Error('Transit feeds HTTP ' + response.status);
      const body = await response.json();
      signal?.throwIfAborted();
      if (!Array.isArray(body?.feeds))
        throw new Error('Malformed transit feed catalog');
      return body.feeds;
    },
    getHistory(feedId, vehicleId, { signal } = {}) {
      signal?.throwIfAborted();
      return fetchTransitHistory(feedId, vehicleId, signal, fetchImpl);
    },
    requestSnapshot(feedId, { signal, lat, lon, radiusKm } = {}) {
      signal?.throwIfAborted();
      if (typeof feedId !== 'string' || !feedId || feedId.length > 160)
        throw new TypeError('A transit feed identifier is required');
      const query = new URLSearchParams();
      if (Number.isFinite(lat)) query.set('lat', String(lat));
      if (Number.isFinite(lon)) query.set('lon', String(lon));
      if (Number.isFinite(radiusKm)) query.set('radiusKm', String(radiusKm));
      const suffix = [...query].length ? `?${query}` : '';
      return Promise.resolve(
        fetchImpl(
          `/api/transit/vehicles/${encodeURIComponent(feedId)}${suffix}`,
          {
            signal,
            headers: { Accept: 'application/json' },
          },
        ),
      ).then((response) => {
        signal?.throwIfAborted();
        return {
          ok: response.ok,
          status: response.status,
          headers: response.headers,
          async json() {
            const body = await response.json();
            signal?.throwIfAborted();
            return body;
          },
        };
      });
    },
    /**
     * Stops near a point for one feed's departures board (TfL StopPoints,
     * Transitland stops). Only kind feeds answer; a GTFS-RT feed 404s.
     */
    async getStops(feedId, { lat, lon, radiusKm, signal } = {}) {
      signal?.throwIfAborted();
      const query = new URLSearchParams({ feed: feedId });
      if (Number.isFinite(lat)) query.set('lat', String(lat));
      if (Number.isFinite(lon)) query.set('lon', String(lon));
      if (Number.isFinite(radiusKm)) query.set('radiusKm', String(radiusKm));
      const response = await fetchImpl(`/api/transit/stops?${query}`, {
        signal,
        headers: { Accept: 'application/json' },
      });
      if (!response.ok)
        throw new Error('Transit stops HTTP ' + response.status);
      const body = await response.json();
      signal?.throwIfAborted();
      if (!Array.isArray(body?.stops))
        throw new Error('Malformed transit stops');
      return body.stops;
    },
    /** Live departures at one stop for one feed's departures board. */
    async getDepartures(feedId, stopId, { signal } = {}) {
      signal?.throwIfAborted();
      const query = new URLSearchParams({ feed: feedId, stop: stopId });
      const response = await fetchImpl(`/api/transit/departures?${query}`, {
        signal,
        headers: { Accept: 'application/json' },
      });
      if (!response.ok)
        throw new Error('Transit departures HTTP ' + response.status);
      const body = await response.json();
      signal?.throwIfAborted();
      if (!Array.isArray(body?.departures))
        throw new Error('Malformed transit departures');
      return body;
    },
    /** Tube/DLR/Overground/Elizabeth-line/Tram line statuses (TfL). */
    async getTubeStatus({ signal } = {}) {
      signal?.throwIfAborted();
      const response = await fetchImpl('/api/transit/tfl/status', {
        signal,
        headers: { Accept: 'application/json' },
      });
      if (!response.ok)
        throw new Error('Transit Tube status HTTP ' + response.status);
      const body = await response.json();
      signal?.throwIfAborted();
      if (!Array.isArray(body?.lines))
        throw new Error('Malformed Tube status');
      return body;
    },
  };
}
