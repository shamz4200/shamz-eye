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

    /** Re-run only the given rate-limited sites; same reply shape. */
    async retryRateLimited(email, sites, { signal } = {}) {
      signal?.throwIfAborted();
      if (
        !Array.isArray(sites) ||
        sites.length === 0 ||
        sites.some((site) => typeof site !== 'string' || !site)
      ) {
        throw new Error('OSINT retry needs at least one site');
      }
      const response = await fetchImpl('/api/osint/holehe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, retrySites: sites }),
        signal,
      });
      const payload = await response.json().catch(() => null);
      signal?.throwIfAborted();
      if (!response.ok || !payload || typeof payload.checked !== 'number') {
        throw new Error('OSINT email retry unavailable');
      }
      return payload;
    },
  };
}
