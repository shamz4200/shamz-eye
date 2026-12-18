/** Start an Amass subdomain enumeration and poll its job until it finishes. */
export function createOsintAmassSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  return {
    async startSearch(domain, { signal } = {}) {
      signal?.throwIfAborted();
      const response = await fetchImpl('/api/osint/amass', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain }),
        signal,
      });
      const payload = await response.json().catch(() => null);
      signal?.throwIfAborted();
      if (response.status === 409 && payload?.jobId) {
        const busy = new Error('OSINT search already running');
        busy.jobId = payload.jobId;
        throw busy;
      }
      if (!response.ok || !payload?.job) {
        throw new Error('OSINT subdomain enumeration unavailable');
      }
      return payload.job;
    },

    async getJob(jobId, { signal } = {}) {
      signal?.throwIfAborted();
      const response = await fetchImpl(
        `/api/osint/amass/${encodeURIComponent(jobId)}`,
        { signal },
      );
      if (!response.ok) throw new Error('OSINT subdomain enumeration unavailable');
      const payload = await response.json();
      signal?.throwIfAborted();
      if (!payload || typeof payload.job !== 'object') {
        throw new Error('Malformed OSINT Amass response');
      }
      return payload.job;
    },
  };
}
