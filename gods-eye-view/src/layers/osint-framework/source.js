/** Fetch the OSINT Framework tool tree (cached by the provider). */
export function createOsintFrameworkSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  return {
    async getTree({ signal } = {}) {
      signal?.throwIfAborted();
      const response = await fetchImpl('/api/osint/framework', { signal });
      const payload = await response.json().catch(() => null);
      signal?.throwIfAborted();
      if (!response.ok || !payload?.tree) {
        throw new Error('OSINT framework unavailable');
      }
      return payload;
    },
  };
}
