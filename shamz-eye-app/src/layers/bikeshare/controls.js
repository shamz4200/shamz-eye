import { msg, t } from '../../i18n/index.js';
import {
  STATUS_POLL_MS,
  STATION_SEARCH_LIMIT,
  STATION_SEARCH_MAX_QUERY,
} from './policy.js';

export function createControls({ state: layerState, services, parts, source }) {
  /** Push a row-controls repaint to the Layers panel, if it subscribed. */
  function _notifyRowControls() {
    layerState._rowControlsListener?.();
  }

  /**
   * Format a station's availability the way the HUD detection id does:
   * "🚲 5/20", with "?" where the status feed has not reported yet.
   */
  function _availabilityLead(record) {
    const bikes = Number.isFinite(record.bikesAvailable)
      ? record.bikesAvailable
      : '?';
    const capacity = Number.isFinite(record.capacity)
      ? record.capacity
      : '?';
    return `🚲 ${bikes}/${capacity}`;
  }

  /**
   * Row-list items for the station search: the matches for the current
   * query, each clickable to select that station on the globe, plus one
   * honest note line when the list is empty or truncated.
   * @returns {{ ariaLabel: string, items: Array<object> }}
   */
  function _stationSearchList() {
    const query = layerState._stationSearch || '';
    const searchStations = parts.queries?.searchStations;
    const matches =
      typeof searchStations === 'function'
        ? searchStations(query, { maxResults: STATION_SEARCH_LIMIT + 1 })
        : [];
    const truncated = matches.length > STATION_SEARCH_LIMIT;
    const page = truncated ? matches.slice(0, STATION_SEARCH_LIMIT) : matches;
    const items = page.map((match) => ({
      id: match.key,
      lead: _availabilityLead(match),
      text: `${match.stationName} · ${match.cityName}`,
      active: match.isSelected === true,
      params: { selectedStationKey: match.key },
    }));
    if (items.length === 0) {
      items.push({
        id: 'station-search-empty',
        text: query.trim()
          ? t('No stations match "{query}"', { query: query.trim() })
          : t(
              'No stations loaded yet. Move the camera over a bikeshare city.',
            ),
        disabled: true,
      });
    } else if (truncated) {
      items.push({
        id: 'station-search-truncated',
        text: t(
          'Showing the first {count} matches. Narrow the search to see more.',
          { count: STATION_SEARCH_LIMIT },
        ),
        disabled: true,
      });
    }
    return {
      ariaLabel: t('Matching stations'),
      items,
    };
  }

  const methods = {
    id: 'bikeshare',

    name: 'Bikeshare',

    icon: '🚲',

    source: 'GBFS',

    updateInterval: STATUS_POLL_MS,

    /**
     * Return a sampled array of detectable station objects for HUD overlay rendering.
     * @param {Object} [options] - Sampling options (maxCount, seed).
     * @returns {Array<{ position: Cesium.Cartesian3, id: string, type: string, skipLabel: boolean }>}
     */
    getDetectableObjects(options = {}) {
      return parts.queries.collectDetectableStations(options);
    },

    /**
     * Snapshot loaded bikeshare stations as plain JSON-safe records for the analyst
     * query engine. On demand only (once per spoken query); [] while the
     * layer is off.
     * @param {number} [maxCount=Infinity] Most records to return.
     * @returns {Array<Object>} {id, name, city, lat, lon, bikesAvailable, docksAvailable, capacity, renting}.
     */
    getAnalystRecords(maxCount = Infinity) {
      if (!layerState._enabled) return [];
      const num = (v) => (Number.isFinite(v) ? v : null);
      const result = [];
      for (const record of layerState._stationRenderMap.values()) {
        if (result.length >= maxCount) break;
        const info = layerState._stationInfoCache
          .get(record.cityId)
          ?.get(record.stationId);
        if (!Number.isFinite(info?.lat) || !Number.isFinite(info?.lon))
          continue;
        result.push({
          id: record.stationName || `Dock ${record.stationId}`,
          name: record.stationName || null,
          city: record.cityId || null,
          lat: info.lat,
          lon: info.lon,
          bikesAvailable: num(record.bikesAvailable),
          docksAvailable: num(record.docksAvailable),
          capacity: num(record.capacity),
          renting: record.isRenting !== false,
        });
      }
      return result;
    },

    /**
     * Return current layer statistics for the UI status display.
     * @returns {{ count: number, lastUpdate: number|null, loading: boolean, loadingLabel?: string, error?: string, degraded?: boolean, stale?: boolean }}
     */
    getStats() {
      const stats = {
        count: layerState._count,
        lastUpdate: layerState._lastUpdate,
        loading: layerState._loading,
      };
      if (layerState._loading) {
        stats.loadingLabel =
          layerState._activeCityIds.size > 0
            ? t('syncing {count} city feeds...', {
                count: layerState._activeCityIds.size,
              })
            : t('scanning nearby systems...');
      }
      // A failed city is only the layer's failure when it left nothing on the
      // map. While other cities still render, the partial failure reads
      // DEGRADED; when every in-range city failed and only previously drawn
      // points remain, they read STALE.
      if (layerState._failedCityIds.size > 0) {
        if (layerState._stationRenderMap.size === 0) {
          stats.error = msg('GBFS fetch error');
        } else {
          stats.degraded = true;
          const allFailed = Array.from(layerState._activeCityIds).every(
            (cityId) => layerState._failedCityIds.has(cityId),
          );
          if (allFailed) stats.stale = true;
        }
      }
      return stats;
    },

    /**
     * Runtime params (DataLayerManager.setLayerParams path).
     * stationSearch: the station-name query typed in the row; stationListOpen:
     * whether the search + results list is open; selectedStationKey: a
     * "cityId:stationId" key to select on the globe (from a search result).
     * A selection naming no loaded station is rejected — the list must
     * never claim to select a station that is not on the map.
     * @param {{ stationSearch?: string, stationListOpen?: boolean, selectedStationKey?: string }} [params]
     */
    setParams(params = {}, { origin = 'programmatic' } = {}) {
      void origin;
      if (params.stationSearch !== undefined) {
        if (typeof params.stationSearch !== 'string') return false;
        layerState._stationSearch = params.stationSearch
          .trim()
          .slice(0, STATION_SEARCH_MAX_QUERY);
        _notifyRowControls();
      }
      if (params.stationListOpen !== undefined) {
        layerState._stationListOpen = params.stationListOpen === true;
        _notifyRowControls();
      }
      if (params.selectedStationKey !== undefined) {
        if (
          typeof params.selectedStationKey !== 'string' ||
          !layerState._stationRenderMap.has(params.selectedStationKey)
        ) {
          return false;
        }
        if (typeof parts.selection?._selectStation !== 'function') {
          return false;
        }
        parts.selection._selectStation(params.selectedStationKey);
        _notifyRowControls();
      }
      return true;
    },

    /** @returns {{ stationSearch: string, stationListOpen: boolean }} Current runtime params. */
    getParams() {
      return {
        stationSearch: layerState._stationSearch,
        stationListOpen: layerState._stationListOpen === true,
      };
    },

    /**
     * Layer-row sub-controls (DataLayerManager row-controls contract): the
     * STATIONS chip, which opens the station search, and — while it is open
     * — the search box plus the matching loaded stations as a clickable
     * list. Clicking a result selects that station on the globe (highlight
     * + availability card), exactly like clicking its dot.
     * @returns {{ chips: Array<object>, search?: object, list?: object }} Row controls.
     */
    getRowControls() {
      const listOpen = layerState._stationListOpen === true;
      const controls = {
        chips: [
          {
            id: 'stations',
            label: t('STATIONS'),
            active: listOpen,
            title: t('Search stations by name'),
            params: { stationListOpen: !listOpen },
          },
        ],
      };
      if (listOpen) {
        controls.search = {
          id: 'station-search',
          param: 'stationSearch',
          placeholder: t('Search stations…'),
          value: layerState._stationSearch,
        };
        controls.list = _stationSearchList();
      }
      return controls;
    },

    /**
     * Install the manager's "row controls changed" callback. Search typing
     * and selection push a re-render through this; nothing else would
     * repaint the row before the next scheduled refresh.
     * @param {(() => void)|null} listener Callback, or null to detach.
     */
    setRowControlsListener(listener) {
      layerState._rowControlsListener =
        typeof listener === 'function' ? listener : null;
    },
  };

  return { methods };
}
