/** Fetch the curated public-webcam list (cached by the provider). */
export function createOsintWebcamsSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  return {
    async getCameras({ signal } = {}) {
      signal?.throwIfAborted();
      const response = await fetchImpl('/api/osint/webcams', { signal });
      const payload = await response.json().catch(() => null);
      signal?.throwIfAborted();
      if (!response.ok || !Array.isArray(payload?.cameras)) {
        throw new Error('Public webcams unavailable');
      }
      return payload;
    },
  };
}
