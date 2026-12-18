/** Post files (data URLs) to the exiftool provider and validate the reply. */
export function createOsintExiftoolSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  return {
    async analysePhoto(dataUrl, { signal } = {}) {
      signal?.throwIfAborted();
      if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
        throw new Error('OSINT photo must be an image data URL');
      }
      const response = await fetchImpl('/api/osint/exiftool', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: dataUrl }),
        signal,
      });
      if (!response.ok)
        throw new Error(`OSINT exiftool HTTP ${response.status}`);
      const payload = await response.json();
      signal?.throwIfAborted();
      if (!payload || typeof payload !== 'object') {
        throw new Error('Malformed OSINT exiftool response');
      }
      if (payload.error && !payload.metadata) {
        throw new Error('OSINT photo metadata unavailable');
      }
      return payload.metadata ?? null;
    },

    /** Analyse up to 10 files (photos, PDFs, videos) in one run. */
    async analyseFiles(dataUrls, { signal } = {}) {
      signal?.throwIfAborted();
      if (
        !Array.isArray(dataUrls) ||
        dataUrls.length === 0 ||
        dataUrls.length > 10 ||
        dataUrls.some(
          (dataUrl) => typeof dataUrl !== 'string' || !dataUrl.startsWith('data:'),
        )
      ) {
        throw new Error('OSINT files must be 1-10 data URLs');
      }
      const response = await fetchImpl('/api/osint/exiftool', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ files: dataUrls }),
        signal,
      });
      if (!response.ok)
        throw new Error(`OSINT exiftool HTTP ${response.status}`);
      const payload = await response.json();
      signal?.throwIfAborted();
      if (!payload || !Array.isArray(payload.results)) {
        throw new Error('Malformed OSINT exiftool response');
      }
      return payload.results;
    },
  };
}
