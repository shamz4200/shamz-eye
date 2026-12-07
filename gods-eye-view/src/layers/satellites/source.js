import { PICKER_GROUPS } from './policy.js';

/**
 * Every CelesTrak group the layer may request: the full picker set plus
 * `starlink`, which the DENSE chip loads as points-only extras (it is not a
 * picker group — see PICKER_GROUPS). `active` stays out: only Space Missions
 * reads it, through its own source. Unknown groups are rejected before any
 * fetch, so a bad tag can never become a path traversal or an upstream call.
 */
const GROUPS = new Set([
  ...PICKER_GROUPS.map((group) => group.path),
  'starlink',
]);

/** Read catalog text from the existing group endpoint using a supplied transport. */
export function createSatelliteSource({
  fetchImpl = (...args) => globalThis.fetch(...args),
} = {}) {
  return {
    async readGroup(group, { signal } = {}) {
      if (!GROUPS.has(group)) throw new TypeError('Unknown satellite group');
      signal?.throwIfAborted();
      const response = await fetchImpl(`/api/celestrak/${group}`, { signal });
      const text = response.ok ? await response.text() : '';
      signal?.throwIfAborted();
      // The proxy serves its last copy, marked STALE-ERROR, when CelesTrak
      // is down.
      const stale = response.headers?.get?.('x-tle-cache') === 'STALE-ERROR';
      return { ok: response.ok, status: response.status, text, stale };
    },
  };
}
