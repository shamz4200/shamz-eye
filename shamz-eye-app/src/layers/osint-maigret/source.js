/** Start a Maigret username dossier search and poll its job until it finishes. */
export function createOsintMaigretSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  return {
    async startSearch(username, { signal, topSites } = {}) {
      signal?.throwIfAborted();
      const body = { username };
      if (topSites !== undefined) body.topSites = topSites;
      const response = await fetchImpl('/api/osint/maigret', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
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
        throw new Error('OSINT username dossier unavailable');
      }
      return payload.job;
    },

    async getJob(jobId, { signal } = {}) {
      signal?.throwIfAborted();
      const response = await fetchImpl(
        `/api/osint/maigret/${encodeURIComponent(jobId)}`,
        { signal },
      );
      if (!response.ok) throw new Error('OSINT username dossier unavailable');
      const payload = await response.json();
      signal?.throwIfAborted();
      if (!payload || typeof payload.job !== 'object') {
        throw new Error('Malformed OSINT Maigret response');
      }
      return payload.job;
    },
  };
}
