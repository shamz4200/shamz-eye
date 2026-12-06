/** Request and validate a complete SHAMZ markets snapshot. */
export function createShamzMarketsSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  return {
    async getSnapshot({ signal } = {}) {
      signal?.throwIfAborted();
      const response = await fetchImpl('/api/shamz-markets', { signal });
      if (!response.ok)
        throw new Error(`SHAMZ markets HTTP ${response.status}`);
      const payload = await response.json();
      signal?.throwIfAborted();
      if (!payload || typeof payload !== 'object')
        throw new Error('Malformed SHAMZ markets response');
      if (payload.error && !payload.assets?.length)
        throw new Error('SHAMZ markets unavailable');
      if (!Array.isArray(payload.assets)) return null;
      for (const asset of payload.assets) {
        if (
          typeof asset?.symbol !== 'string' ||
          !Number.isFinite(asset?.price)
        ) {
          return null;
        }
      }
      return payload;
    },
  };
}
