/** Check an email address with Holehe (synchronous — a run takes ~17s). */
export function createOsintHoleheSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  return {
    async checkEmail(email, { signal } = {}) {
      signal?.throwIfAborted();
      const response = await fetchImpl('/api/osint/holehe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
        signal,
      });
      const payload = await response.json().catch(() => null);
      signal?.throwIfAborted();
      if (!response.ok || !payload || typeof payload.checked !== 'number') {
        throw new Error('OSINT email check unavailable');
      }
      return payload;
    },
  };
}
