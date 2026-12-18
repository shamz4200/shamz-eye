import {
  DIRECTORY_ENDPOINT,
  NOW_PLAYING_ENDPOINT,
  RADIO_UUID_RE,
} from './policy.js';

/** Supply directory metadata and click reporting; audio stays with the broadcaster. */
export function createRadioSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  return {
    async getDirectory({ signal } = {}) {
      signal?.throwIfAborted();
      const response = await fetchImpl(DIRECTORY_ENDPOINT, { signal });
      if (!response.ok)
        throw new Error(`Radio directory returned ${response.status}`);
      const body = await response.json();
      signal?.throwIfAborted();
      return body;
    },
    async recordClick(id, { signal } = {}) {
      if (typeof id !== 'string' || !RADIO_UUID_RE.test(id))
        throw new Error('Invalid radio station id');
      signal?.throwIfAborted();
      const response = await fetchImpl(
        `/api/radio/click/${encodeURIComponent(id)}`,
        {
          method: 'POST',
          signal,
        },
      );
      signal?.throwIfAborted();
      if (!response.ok)
        throw new Error(`Radio click returned ${response.status}`);
    },
    /**
     * Resolve Icecast now-playing songs for the given stations. The server
     * matches by stream URL (then station name) and returns only the songs
     * that matched, keyed by the requested stream URL.
     */
    async getNowPlaying(stations, { signal } = {}) {
      if (!Array.isArray(stations) || stations.length === 0)
        throw new Error('No radio stations requested');
      signal?.throwIfAborted();
      const response = await fetchImpl(NOW_PLAYING_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          stations: stations.map((station) => ({
            url: station.streamUrl,
            name: station.name,
          })),
        }),
        signal,
      });
      signal?.throwIfAborted();
      if (!response.ok)
        throw new Error(`Radio now-playing returned ${response.status}`);
      const body = await response.json();
      signal?.throwIfAborted();
      if (
        !body ||
        typeof body !== 'object' ||
        Array.isArray(body) ||
        typeof body.songs !== 'object' ||
        body.songs === null ||
        Array.isArray(body.songs) ||
        typeof body.stale !== 'boolean' ||
        (body.updatedAt !== null && typeof body.updatedAt !== 'string')
      )
        throw new Error('Radio now-playing response was malformed');
      return body;
    },
  };
}
