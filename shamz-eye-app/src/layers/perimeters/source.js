import { readResponseJsonCapped } from '../../sources/httpBody.js';

// A portable export (package.json): no i18n here. Failures stay English data;
// the Layers panel shows them translated.
const msg = (text) => text;

/** Request a normalized snapshot through the bounded, same-origin perimeter proxy. */
export function createWfigsPerimeterSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  // Per-source status from the last successful snapshot (`sources` in the
  // provider payload), or null before the first fetch. The layer surfaces
  // it in getStats so a dead EFFIS/CWFIS reads as a degraded source, not a
  // quiet gap in the data.
  let _lastSources = null;
  return {
    async getSnapshot({ signal } = {}) {
      signal?.throwIfAborted();
      const response = await fetchImpl('/api/fire-perimeters', { signal });
      if (!response.ok) throw new Error(`WFIGS HTTP ${response.status}`);
      const payload = await readResponseJsonCapped(
        response,
        80 * 1024 * 1024,
        signal,
      );
      signal?.throwIfAborted();
      if (!Array.isArray(payload?.rows))
        throw new Error(msg('Malformed perimeter snapshot'));
      _lastSources = Array.isArray(payload?.sources) ? payload.sources : null;
      return payload.rows;
    },

    /** @returns {?Array<{source: string, ok: boolean, count: number}>} */
    getSourceStatus() {
      return _lastSources;
    },
  };
}
