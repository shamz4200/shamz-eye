import { CITY_BY_ID } from './registry.js';
import {
  STATION_SEARCH_LIMIT,
  STATION_SEARCH_MAX_QUERY,
} from './policy.js';

export function createQueries({ state: layerState, services, parts, source }) {
  /**
   * Build a compact HUD detection ID string for a station.
   * Truncates long names to 24 chars for readability.
   * @param {Object} record - Render record from _stationRenderMap.
   * @returns {string} Formatted label like "Station Name [5/20]".
   */

  function buildDetectionId(record) {
    const bikes = Number.isFinite(record.bikesAvailable)
      ? record.bikesAvailable
      : '?';
    const capacity = Number.isFinite(record.capacity) ? record.capacity : '?';
    // Render record stores the station name under `stationName` (see the render-map
    // shape), so `record.name` was always undefined → every label read "Dock N".
    const label = record.stationName || `Dock ${record.stationId}`;
    // Truncate long station names to keep HUD readable
    const short = label.length > 24 ? label.slice(0, 22) + '…' : label;
    return `🚲 ${short} [${bikes}/${capacity}]`;
  }

  /**
   * Collect a sampled subset of visible stations for HUD detection overlay rendering.
   * Uses a deterministic stride pattern controlled by options.seed and options.maxCount
   * to avoid overcrowding the HUD while still providing broad coverage.
   * @param {Object} [options]
   * @param {number} [options.maxCount] - Maximum number of detectable objects to return.
   * @param {number} [options.seed] - Seed for deterministic stride offset selection.
   * @returns {Array<{ position: Cesium.Cartesian3, id: string, type: string, skipLabel: boolean }>}
   */

  function collectDetectableStations(options = {}) {
    if (
      !layerState._enabled ||
      !layerState._pointCollection ||
      !layerState._pointCollection.show ||
      layerState._stationRenderMap.size === 0
    )
      return [];

    // Gather all visible station records (include selected even though its point is hidden)
    const records = [];
    for (const record of layerState._stationRenderMap.values()) {
      const isSelected = record.key === layerState._selectedKey;
      if ((!record.point?.show && !isSelected) || !record.point?.position)
        continue;
      records.push(record);
    }
    if (records.length === 0) return [];

    // Deterministic subsampling: pick every Nth station, offset by seed
    const maxCount = Number.isFinite(options.maxCount)
      ? Math.max(1, Math.floor(options.maxCount))
      : records.length;
    const seed = Number.isFinite(options.seed) ? Math.floor(options.seed) : 0;
    const stride = Math.max(1, Math.ceil(records.length / maxCount));
    const start = ((seed % stride) + stride) % stride;

    const result = [];
    for (let i = start; i < records.length; i += stride) {
      const record = records[i];
      result.push({
        position: record.point.position,
        sourceId: record.key,
        id: buildDetectionId(record),
        type: 'VEH',
        skipLabel: record.key === layerState._selectedKey,
      });
      if (result.length >= maxCount) break;
    }

    return result;
  }

  /**
   * Search loaded stations by name for the Bikeshare row list.
   *
   * Matches a case-insensitive substring of the station name or of the
   * city display name, so "london" lists the loaded London stations and
   * "kings cross" finds the station itself. An empty query returns the
   * first stations alphabetically, so an opened list is browsable before
   * the user types. Results are sorted by station name, then city, and
   * capped — the list is a picker, not a dump of every loaded station.
   * Only stations currently rendered (in camera range) are searchable;
   * a station whose city has not loaded yet cannot match.
   * @param {string} [query=''] - Substring to match.
   * @param {Object} [options]
   * @param {number} [options.maxResults] - Maximum matches to return.
   * @returns {Array<{ key: string, stationId: string, cityId: string, stationName: string, cityName: string, bikesAvailable: number|null, docksAvailable: number|null, capacity: number|null, isSelected: boolean }>}
   */
  function searchStations(query = '', { maxResults = STATION_SEARCH_LIMIT } = {}) {
    const needle = String(query ?? '')
      .trim()
      .toLowerCase()
      .slice(0, STATION_SEARCH_MAX_QUERY);
    const limit = Number.isFinite(maxResults)
      ? Math.max(1, Math.floor(maxResults))
      : STATION_SEARCH_LIMIT;
    const matches = [];
    for (const record of layerState._stationRenderMap.values()) {
      const stationName = String(record.stationName || '').trim();
      const cityName = CITY_BY_ID.get(record.cityId)?.city || record.cityId || '';
      if (needle) {
        const haystack = `${stationName}\n${cityName}`.toLowerCase();
        if (!haystack.includes(needle)) continue;
      }
      matches.push({
        key: record.key,
        stationId: record.stationId,
        cityId: record.cityId,
        stationName: stationName || `Dock ${record.stationId}`,
        cityName,
        bikesAvailable: Number.isFinite(record.bikesAvailable)
          ? record.bikesAvailable
          : null,
        docksAvailable: Number.isFinite(record.docksAvailable)
          ? record.docksAvailable
          : null,
        capacity: Number.isFinite(record.capacity) ? record.capacity : null,
        isSelected: record.key === layerState._selectedKey,
      });
    }
    matches.sort((a, b) =>
      a.stationName.localeCompare(b.stationName, 'en', {
        sensitivity: 'base',
      }) || a.cityName.localeCompare(b.cityName, 'en', { sensitivity: 'base' }),
    );
    return matches.slice(0, limit);
  }

  return { buildDetectionId, collectDetectableStations, searchStations };
}
