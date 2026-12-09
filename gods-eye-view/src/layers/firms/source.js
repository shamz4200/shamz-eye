/** Construct the existing live-fire endpoint without making a request. */
export function createFirmsSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  return {
    /**
     * @param {{ signal?: AbortSignal, window?: '24h'|'7d' }} [options]
     * `window` selects the trailing window the proxy serves; anything else
     * falls back to the 24 h default so a stale caller can never ask for a
     * window the proxy does not cache.
     */
    async getSnapshot({ signal, window = '24h' } = {}) {
      signal?.throwIfAborted();
      const safeWindow = window === '7d' ? '7d' : '24h';
      const response = await fetchImpl(`/api/firms?window=${safeWindow}`, {
        signal,
        cache: 'no-store',
      });
      let payload;
      try {
        payload = await response.json();
      } catch {
        /* status below remains authoritative */
      }
      signal?.throwIfAborted();
      if (!response.ok) {
        if (response.status === 503 && payload?.error === 'no_key')
          return { keyRequired: true };
        throw new Error(`FIRMS HTTP ${response.status}`);
      }
      if (!Array.isArray(payload?.fires))
        throw new Error('Malformed fire snapshot');
      return payload;
    },
  };
}
