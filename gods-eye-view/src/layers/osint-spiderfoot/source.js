/** Start a SpiderFoot domain-intelligence run and poll its job until it finishes. */
export function createOsintSpiderfootSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  return {
    async startSearch(domain, { signal } = {}) {
      signal?.throwIfAborted();
      const response = await fetchImpl('/api/osint/spiderfoot', {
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
        throw new Error('OSINT domain intelligence unavailable');
      }
      return payload.job;
    },

    async getJob(jobId, { signal } = {}) {
      signal?.throwIfAborted();
      const response = await fetchImpl(
        `/api/osint/spiderfoot/${encodeURIComponent(jobId)}`,
        { signal },
      );
      if (!response.ok) throw new Error('OSINT domain intelligence unavailable');
      const payload = await response.json();
      signal?.throwIfAborted();
      if (!payload || typeof payload.job !== 'object') {
        throw new Error('Malformed OSINT SpiderFoot response');
      }
      return payload.job;
    },
  };
}
