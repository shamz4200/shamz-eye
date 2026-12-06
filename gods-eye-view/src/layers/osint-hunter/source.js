/** Find employee emails at a company domain with Hunter.io (synchronous — a search takes ~2-5s). */
export function createOsintHunterSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  return {
    async searchDomain(domain, { signal } = {}) {
      signal?.throwIfAborted();
      const response = await fetchImpl('/api/osint/hunter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain }),
        signal,
      });
      const payload = await response.json().catch(() => null);
      signal?.throwIfAborted();
      if (!response.ok || !payload || !Array.isArray(payload.emails)) {
        throw new Error('Hunter search unavailable');
      }
      return payload;
    },
  };
}
