/** Start a reverse image search and poll its job until it finishes. */
export function createOsintReverseImageSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  async function readError(response, payload) {
    const error = new Error('OSINT reverse image search unavailable');
    error.status = response.status;
    if (payload && typeof payload.error === 'string') error.code = payload.error;
    return error;
  }

  return {
    async startSearch({ image, imageUrl } = {}, { signal } = {}) {
      signal?.throwIfAborted();
      const body = image ? { image } : { image_url: imageUrl };
      const response = await fetchImpl('/api/osint/reverse-image', {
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
        throw await readError(response, payload);
      }
      return payload.job;
    },

    async getJob(jobId, { signal } = {}) {
      signal?.throwIfAborted();
      const response = await fetchImpl(
        `/api/osint/reverse-image/${encodeURIComponent(jobId)}`,
        { signal },
      );
      if (!response.ok) throw new Error('OSINT reverse image search unavailable');
      const payload = await response.json();
      signal?.throwIfAborted();
      if (!payload || typeof payload.job !== 'object') {
        throw new Error('Malformed OSINT reverse image response');
      }
      return payload.job;
    },

    async getStatus({ signal } = {}) {
      signal?.throwIfAborted();
      const response = await fetchImpl('/api/osint/reverse-image/status', { signal });
      if (!response.ok) throw new Error('OSINT reverse image status unavailable');
      const payload = await response.json();
      signal?.throwIfAborted();
      if (!payload || typeof payload.usage !== 'object') {
        throw new Error('Malformed OSINT reverse image status');
      }
      return payload;
    },
  };
}
