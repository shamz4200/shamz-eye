import * as Cesium from 'cesium';
import { t } from '../../i18n/index.js';
import {
  EARTHQUAKE_OVERLAY_SOURCE_ID,
  EARTHQUAKE_OVERLAY_COHORT_LIMIT,
  EARTHQUAKE_OVERLAY_COLLISION_CAPACITY,
  depthColor,
  createEarthquakeOverlayEntry,
  selectEarthquakeOverlayCohort,
  mapAnalystRecord,
} from './model.js';
import { EARTHQUAKE_MIN_MAGS } from './records.js';
import {
  EARTHQUAKE_SOURCES,
  EARTHQUAKE_WINDOWS,
} from './source.js';
export * from './model.js';
export {
  createUsgsEarthquakeSource,
  createEmscEarthquakeSource,
  createEarthquakeSource,
} from './source.js';

// A portable package (no i18n): the error stays English data and the layer
// panel shows it translated.
const msg = (text) => text;

/** Own one earthquake display and its refresh lifecycle. */
export function createEarthquakesLayer({ source, overlayHost } = {}) {
  if (typeof source?.getSnapshot !== 'function')
    throw new TypeError('Earthquakes require a snapshot source');
  if (!overlayHost) throw new TypeError('Earthquakes require an overlay host');
  let _viewer = null;
  let _request = null;
  let _dataSource = null;
  let _count = 0;
  let _tsunamiCount = 0;
  let _lastUpdate = null;
  let _lastError = null;
  let _enabled = false;
  // Panel state. Defaults are the long-standing view: USGS, trailing 24h,
  // M2.5+. The layer name stays plain "Earthquakes" — the chips carry the
  // active window, floor and feed, so no suffix can go stale.
  let _window = '24h';
  let _minMag = 2.5;
  let _feed = 'usgs';
  let _rowControlsListener = null;

  /** Push a row-controls repaint to the Layers panel, if it subscribed. */
  function _notifyRowControls() {
    try {
      _rowControlsListener?.();
    } catch (error) {
      console.warn('[Data:Earthquakes] row-controls listener failed:', error);
    }
  }

  /** Refetch the active feed with the panel's window, floor and source. */
  async function refresh() {
    if (!_enabled || !_dataSource) return false;
    _request?.abort();
    const request = new AbortController();
    _request = request;
    try {
      const rows = await source.getSnapshot({
        signal: request.signal,
        window: _window,
        minMag: _minMag,
        source: _feed,
      });
      if (request.signal.aborted || _request !== request || !_enabled)
        return false;

      const nextEntities = [];
      let count = 0;
      let tsunamiCount = 0;
      const overlayEntries = [];

      for (const {
        stableId,
        usgsId,
        source: rowSource,
        lon,
        lat,
        depthKm,
        mag,
        place,
        time,
        tsunami,
      } of rows) {
        count++;
        if (tsunami === true) tsunamiCount++;
        const baseRadius = Math.pow(2, mag) * 1000;
        const color = depthColor(depthKm || 0);
        const isSignificant = mag >= 5.0;
        const fillAlpha = isSignificant ? 0.4 : 0.3;
        const outlineAlpha = isSignificant ? 1.0 : 0.8;

        const position = Cesium.Cartesian3.fromDegrees(lon, lat);
        nextEntities.push(
          new Cesium.Entity({
            id: `earthquake:${stableId}`,
            position,
            ellipse: {
              // Static axes — see the module header. A CallbackProperty here
              // re-tessellates the clamped ground geometry every frame.
              semiMajorAxis: baseRadius,
              semiMinorAxis: baseRadius,
              material: new Cesium.ColorMaterialProperty(
                color.withAlpha(fillAlpha),
              ),
              outline: true,
              outlineColor: color.withAlpha(outlineAlpha),
              outlineWidth: isSignificant ? 3 : 2,
              heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
            },
            properties: {
              // Analyst seam (additive): the USGS event id (e.g. "us7000abcd").
              usgsId,
              stableId,
              source: rowSource ?? _feed,
              mag,
              place,
              time,
              depth: depthKm,
              tsunami: tsunami === true,
            },
          }),
        );
        overlayEntries.push(
          createEarthquakeOverlayEntry({
            id: String(stableId),
            position,
            magnitude: mag,
            accent: color.toCssColorString(),
            tsunami: tsunami === true,
          }),
        );
      }

      _dataSource.entities.removeAll();
      for (const entity of nextEntities) _dataSource.entities.add(entity);
      if (_enabled) {
        overlayHost.setEntries(
          EARTHQUAKE_OVERLAY_SOURCE_ID,
          selectEarthquakeOverlayCohort(overlayEntries),
          {
            cohortLimit: EARTHQUAKE_OVERLAY_COHORT_LIMIT,
            collisionCapacity: EARTHQUAKE_OVERLAY_COLLISION_CAPACITY,
            moving: false,
          },
        );
      }

      _count = count;
      _tsunamiCount = tsunamiCount;
      _lastUpdate = Date.now();
      _lastError = null;
      console.log(
        `[Data:Earthquakes] Updated: ${_count} events (M${_minMag}+ · ${_window} · ${_feed.toUpperCase()}${_tsunamiCount ? ` · ${_tsunamiCount} tsunami` : ''})`,
      );
      return true;
    } catch (e) {
      if (request.signal.aborted || _request !== request || !_enabled)
        return false;
      console.warn('[Data:Earthquakes] Fetch error:', e);
      _lastError = e?.message || msg('Earthquake source unavailable');
      // Alive means enabled — not "has results yet". A failed fetch shows
      // the error in stats (the row reports it) instead of failing the
      // enable: returning false here would make the lifecycle reject the
      // enable and roll the toggle back (same class as the fixed
      // OSINT-enable bug).
      return true;
    } finally {
      if (_request === request) _request = null;
    }
  }

  const layer = {
    id: 'earthquakes',
    name: 'Earthquakes',
    icon: '🌋',
    source: 'USGS · EMSC',
    updateInterval: 60000,

    init(viewer) {
      if (_viewer) throw new Error('Earthquake layer is already initialized');
      _viewer = viewer;
      _dataSource = new Cesium.CustomDataSource('earthquakes');
      _dataSource.show = false;
      viewer.dataSources.add(_dataSource);
      _count = 0;
      _tsunamiCount = 0;
      _lastUpdate = null;
      _lastError = null;
      _enabled = false;
      overlayHost.setVisible(EARTHQUAKE_OVERLAY_SOURCE_ID, false);
      console.log('[Data:Earthquakes] Initialized');
    },

    enable(viewer) {
      _enabled = true;
      // No continuous-render hold: the discs are static geometry now, so the
      // layer has no per-frame animator to keep the render loop alive for.
      if (_dataSource) _dataSource.show = true;
      overlayHost.setVisible(EARTHQUAKE_OVERLAY_SOURCE_ID, true);
    },

    disable(viewer) {
      _request?.abort();
      _request = null;
      _enabled = false;
      if (_dataSource) _dataSource.show = false;
      overlayHost.clearSource(EARTHQUAKE_OVERLAY_SOURCE_ID);
      overlayHost.setVisible(EARTHQUAKE_OVERLAY_SOURCE_ID, false);
    },

    async update(viewer) {
      return refresh();
    },

    destroy(viewer = _viewer) {
      _request?.abort();
      _request = null;
      _viewer = null;
      _enabled = false;
      overlayHost.clearSource(EARTHQUAKE_OVERLAY_SOURCE_ID);
      overlayHost.setVisible(EARTHQUAKE_OVERLAY_SOURCE_ID, false);
      if (_dataSource) {
        viewer.dataSources.remove(_dataSource, true);
        _dataSource = null;
      }
      _count = 0;
      _tsunamiCount = 0;
      _lastUpdate = null;
      _lastError = null;
    },

    /**
     * Snapshot the layer's in-memory earthquake records as plain JSON-safe
     * objects for the analyst query engine. On-demand only (called at most
     * once per spoken query) — zero per-frame cost, no listeners, no caching.
     * Returns [] while the layer is disabled or empty.
     * @param {number} [maxCount=2000] - Maximum records to return (truncation).
     * @returns {Array<Object>} See mapAnalystRecord for the record shape.
     */
    getAnalystRecords(maxCount = 2000) {
      if (!_dataSource || !_dataSource.show) return [];
      const entities = _dataSource.entities.values;
      if (!entities.length) return [];
      const limit = Number.isFinite(maxCount)
        ? Math.max(1, Math.floor(maxCount))
        : 2000;
      const now = Cesium.JulianDate.now();
      const result = [];
      for (const entity of entities) {
        if (result.length >= limit) break;
        const cartesian = entity.position
          ? entity.position.getValue(now)
          : null;
        const carto = cartesian
          ? Cesium.Cartographic.fromCartesian(cartesian)
          : null;
        const p = entity.properties;
        result.push(
          mapAnalystRecord(
            {
              id:
                p?.usgsId?.getValue(now) ??
                p?.stableId?.getValue(now) ??
                null,
              mag: p?.mag?.getValue(now),
              place: p?.place?.getValue(now),
              time: p?.time?.getValue(now),
              depth: p?.depth?.getValue(now),
              lat: carto ? Cesium.Math.toDegrees(carto.latitude) : null,
              lon: carto ? Cesium.Math.toDegrees(carto.longitude) : null,
              tsunami: p?.tsunami?.getValue(now) === true,
              source: p?.source?.getValue(now) ?? null,
            },
            result.length,
          ),
        );
      }
      return result;
    },

    getStats() {
      return {
        count: _count,
        lastUpdate: _lastUpdate,
        error: _lastError,
        // The panel meta line reads stats.source, so it shows the active
        // feed (USGS/EMSC) instead of the static descriptor source.
        source: _feed === 'emsc' ? 'EMSC' : 'USGS',
        window: _window,
        minMag: _minMag,
        tsunamiCount: _tsunamiCount,
      };
    },

    /**
     * Runtime params (DataLayerManager.setLayerParams path). window is the
     * trailing window ('24h' | '30d'), minMag the magnitude floor (2.5 |
     * 1.0), source the feed ('usgs' | 'emsc'). An unknown value is rejected
     * so the panel can never put the layer in a state it cannot fetch. A
     * change while enabled refetches at once — the manager does not
     * re-poll on a params change, and a toggle that waits up to a minute
     * to take effect reads as broken.
     * @param {{ window?: string, minMag?: number, source?: string }} [params]
     * @returns {boolean} Whether every supplied param was accepted.
     */
    setParams(params = {}, { origin = 'programmatic' } = {}) {
      void origin;
      let changed = false;
      if (params.window !== undefined) {
        if (!EARTHQUAKE_WINDOWS.includes(params.window)) return false;
        if (params.window !== _window) {
          _window = params.window;
          changed = true;
        }
      }
      if (params.minMag !== undefined) {
        if (!EARTHQUAKE_MIN_MAGS.includes(params.minMag)) return false;
        if (params.minMag !== _minMag) {
          _minMag = params.minMag;
          changed = true;
        }
      }
      if (params.source !== undefined) {
        if (!EARTHQUAKE_SOURCES.includes(params.source)) return false;
        if (params.source !== _feed) {
          _feed = params.source;
          changed = true;
        }
      }
      if (changed) {
        _notifyRowControls();
        if (_enabled) void refresh();
      }
      return true;
    },

    /** @returns {{ window: string, minMag: number, source: string }} Current runtime params. */
    getParams() {
      return { window: _window, minMag: _minMag, source: _feed };
    },

    /**
     * Layer-row sub-controls (DataLayerManager row-controls contract):
     * time-window chips (24H / 30D), magnitude-floor chips (M2.5+ / M1+)
     * and feed chips (USGS / EMSC). Each chip declares the whole new param
     * value, so the panel stays stateless.
     * @returns {{ chips: Array<object> }} Row controls.
     */
    getRowControls() {
      return {
        chips: [
          {
            id: 'window-24h',
            label: t('24H'),
            active: _window === '24h',
            title: t('Show the last 24 hours of earthquakes'),
            params: { window: '24h' },
          },
          {
            id: 'window-30d',
            label: t('30D'),
            active: _window === '30d',
            title: t('Show the last 30 days of earthquakes'),
            params: { window: '30d' },
          },
          {
            id: 'mag-2-5',
            label: t('M2.5+'),
            active: _minMag === 2.5,
            title: t('Show magnitude 2.5 and above only'),
            params: { minMag: 2.5 },
          },
          {
            id: 'mag-1-0',
            label: t('M1+'),
            active: _minMag === 1.0,
            title: t('Show magnitude 1.0 and above'),
            params: { minMag: 1.0 },
          },
          {
            id: 'feed-usgs',
            label: t('USGS'),
            active: _feed === 'usgs',
            title: t('Use the USGS feed'),
            params: { source: 'usgs' },
          },
          {
            id: 'feed-emsc',
            label: t('EMSC'),
            active: _feed === 'emsc',
            title: t('Use the EMSC feed'),
            params: { source: 'emsc' },
          },
        ],
      };
    },

    /**
     * Install the manager's "row controls changed" callback. A param change
     * pushes a re-render through this; nothing else would repaint the row
     * before the next scheduled refresh.
     * @param {(() => void)|null} listener Callback, or null to detach.
     */
    setRowControlsListener(listener) {
      _rowControlsListener =
        typeof listener === 'function' ? listener : null;
    },
  };
  return layer;
}
