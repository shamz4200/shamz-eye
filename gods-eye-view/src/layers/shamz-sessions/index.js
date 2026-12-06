import * as Cesium from 'cesium';
import { t } from '../../i18n/index.js';
import {
  clearOverlaySource,
  setOverlayEntries,
  setOverlaySourceVisible,
} from '../../overlays/worldOverlay.js';

const OVERLAY_SOURCE_ID = 'shamz-sessions';

/** Own the SHAMZ market-session display and its refresh lifecycle. */
export function createShamzSessionsLayer({ source } = {}) {
  if (typeof source?.getSnapshot !== 'function')
    throw new TypeError('SHAMZ sessions require a snapshot source');
  let _viewer = null;
  let _dataSource = null;
  let _count = 0;
  let _lastUpdate = null;
  let _lastError = null;
  let _enabled = false;

  const layer = {
    id: 'shamz-sessions',
    name: 'SHAMZ Market Sessions',
    icon: '◐',
    source: 'Session clock · UTC',
    updateInterval: 60000,

    init(viewer) {
      if (_viewer) throw new Error('SHAMZ sessions layer is already initialized');
      _viewer = viewer;
      _dataSource = new Cesium.CustomDataSource('shamz-sessions');
      _dataSource.show = false;
      viewer.dataSources.add(_dataSource);
      setOverlaySourceVisible(OVERLAY_SOURCE_ID, false);
      _count = 0;
      _lastUpdate = null;
      _lastError = null;
      _enabled = false;
      console.log('[Data:ShamzSessions] Initialized');
    },

    enable() {
      _enabled = true;
      if (_dataSource) _dataSource.show = true;
      setOverlaySourceVisible(OVERLAY_SOURCE_ID, true);
    },

    disable() {
      _enabled = false;
      if (_dataSource) _dataSource.show = false;
      setOverlaySourceVisible(OVERLAY_SOURCE_ID, false);
    },

    async update() {
      if (!_enabled || !_dataSource) return false;
      try {
        const rows = await source.getSnapshot();
        if (!_enabled) return false;
        const nextEntities = [];
        const overlayEntries = [];
        for (const row of rows) {
          const color = row.open
            ? Cesium.Color.fromCssColorString('#d4af37')
            : Cesium.Color.fromCssColorString('#666666');
          nextEntities.push(
            new Cesium.Entity({
              id: `shamz-session:${row.id}`,
              position: Cesium.Cartesian3.fromDegrees(row.lon, row.lat),
              ellipse: {
                semiMajorAxis: 400000,
                semiMinorAxis: 400000,
                material: new Cesium.ColorMaterialProperty(
                  color.withAlpha(row.open ? 0.35 : 0.15),
                ),
                outline: true,
                outlineColor: color.withAlpha(0.9),
                outlineWidth: row.open ? 3 : 1,
                heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
              },
              properties: {
                city: row.city,
                open: row.open,
              },
            }),
          );
          // Runtime world text goes through the shared world-overlay host,
          // never a raw Cesium label (see noCesiumLabels guard).
          overlayEntries.push({
            id: `shamz-session:${row.id}`,
            position: Cesium.Cartesian3.fromDegrees(row.lon, row.lat),
            variant: 'label',
            title: `${row.city.toUpperCase()} · ${row.open ? t('OPEN') : t('CLOSED')}`,
            details: [],
            accent: row.open ? '#ffd76a' : '#aaaaaa',
            horizonCull: true,
          });
        }
        _dataSource.entities.removeAll();
        for (const entity of nextEntities) _dataSource.entities.add(entity);
        setOverlayEntries(OVERLAY_SOURCE_ID, overlayEntries);
        _count = nextEntities.length;
        _lastUpdate = Date.now();
        _lastError = null;
        console.log(`[Data:ShamzSessions] Updated: ${_count} sessions`);
        return true;
      } catch (e) {
        if (!_enabled) return false;
        console.warn('[Data:ShamzSessions] Update error:', e);
        _lastError = e?.message || t('SHAMZ sessions unavailable');
        return false;
      }
    },

    destroy(viewer = _viewer) {
      _enabled = false;
      _viewer = null;
      clearOverlaySource(OVERLAY_SOURCE_ID);
      setOverlaySourceVisible(OVERLAY_SOURCE_ID, false);
      if (_dataSource) {
        viewer.dataSources.remove(_dataSource, true);
        _dataSource = null;
      }
      _count = 0;
      _lastUpdate = null;
      _lastError = null;
    },

    getStats() {
      return {
        count: _count,
        lastUpdate: _lastUpdate,
        error: _lastError,
      };
    },
  };
  return layer;
}
