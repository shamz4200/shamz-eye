import * as Cesium from 'cesium';
import { bindOsintPanelLayout, placeOsintPanel } from '../osint-panel-layout.js';
import { t } from '../../i18n/index.js';
import {
  clearOverlaySource,
  setOverlayEntries,
  setOverlaySourceVisible,
} from '../../overlays/worldOverlay.js';

const OVERLAY_SOURCE_ID = 'osint-exiftool';

const esc = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** Own the OSINT photo-metadata panel and its globe pin. */
export function createOsintExiftoolLayer({ source } = {}) {
  if (typeof source?.analysePhoto !== 'function')
    throw new TypeError('OSINT exiftool requires an analysePhoto source');
  let _viewer = null;
  let _dataSource = null;
  let _panel = null;
  let _body = null;
  let _input = null;
  let _metadata = null;
  let _request = null;
  let _count = 0;
  let _lastUpdate = null;
  let _lastError = null;
  let _enabled = false;

  function renderPin() {
    if (!_dataSource) return;
    _dataSource.entities.removeAll();
    const pin = _metadata?.pin ?? null;
    if (!pin) {
      setOverlayEntries(OVERLAY_SOURCE_ID, []);
      _count = 0;
      return;
    }
    const color = Cesium.Color.fromCssColorString('#d4af37');
    _dataSource.entities.add(
      new Cesium.Entity({
        id: 'osint-exiftool:photo',
        position: Cesium.Cartesian3.fromDegrees(pin.lon, pin.lat),
        ellipse: {
          semiMajorAxis: 200000,
          semiMinorAxis: 200000,
          material: new Cesium.ColorMaterialProperty(color.withAlpha(0.35)),
          outline: true,
          outlineColor: color.withAlpha(0.9),
          outlineWidth: 3,
          heightReference: Cesium.HeightReference.CLAMP_TO_GROUND,
        },
        properties: {
          lat: pin.lat,
          lon: pin.lon,
        },
      }),
    );
    setOverlayEntries(OVERLAY_SOURCE_ID, [
      {
        id: 'osint-exiftool:photo',
        position: Cesium.Cartesian3.fromDegrees(pin.lon, pin.lat),
        variant: 'label',
        title: t('Photo location'),
        details: [],
        accent: '#ffd76a',
        horizonCull: true,
      },
    ]);
    _count = 1;
  }

  function render() {
    if (!_body) return;
    const metadata = _metadata;
    let lines = `<div style="color:#e8c15a;font-weight:bold">${t('OSINT Photo Metadata')}</div>`;
    if (!metadata) {
      lines += `<div style="color:#888888;margin-top:6px">${t('Choose a photo to read its hidden metadata.')}</div>`;
    } else {
      if (metadata.pin) {
        lines += `<div style="margin-top:6px;color:#ffffff">${t('GPS {lat}, {lon}', { lat: metadata.pin.lat, lon: metadata.pin.lon })}</div>`;
      } else {
        lines += `<div style="margin-top:6px;color:#ffb020">${t('No GPS in this photo')}</div>`;
      }
      if (metadata.dateTaken) {
        lines += `<div style="color:#cccccc">${t('Taken {date}', { date: esc(metadata.dateTaken) })}</div>`;
      }
      if (metadata.camera) {
        lines += `<div style="color:#cccccc">${t('Camera {camera}', { camera: esc(metadata.camera) })}</div>`;
      }
      if (metadata.fileName) {
        lines += `<div style="color:#888888">${esc(metadata.fileName)}</div>`;
      }
    }
    if (_lastError) {
      lines += `<div style="color:#ff8080;margin-top:6px">${esc(_lastError)}</div>`;
    }
    _body.innerHTML = lines;
  }

  async function onFileChosen(event) {
    const file = event?.target?.files?.[0];
    if (!file || !_enabled) return;
    _request?.abort();
    const request = new AbortController();
    _request = request;
    _lastError = null;
    render();
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error('OSINT photo read failed'));
        reader.readAsDataURL(file);
      });
      if (request.signal.aborted) return;
      const metadata = await source.analysePhoto(dataUrl, {
        signal: request.signal,
      });
      if (request.signal.aborted || _request !== request || !_enabled) return;
      _metadata = metadata;
      _lastUpdate = Date.now();
      _lastError = null;
      renderPin();
      render();
      console.log('[Data:OsintExiftool] Analysed photo');
    } catch (e) {
      if (request.signal.aborted || _request !== request || !_enabled) return;
      console.warn('[Data:OsintExiftool] Analyse error:', e);
      _lastError = e?.message || t('Photo metadata unavailable');
      render();
    } finally {
      if (_request === request) _request = null;
    }
  }

  const layer = {
    id: 'osint-exiftool',
    name: 'OSINT Photo Metadata',
    icon: '◉',
    source: 'exiftool · local',
    updateInterval: 60000,

    init(viewer) {
      if (_panel) throw new Error('OSINT exiftool layer is already initialized');
      _viewer = viewer;
      _dataSource = new Cesium.CustomDataSource('osint-exiftool');
      _dataSource.show = false;
      viewer.dataSources.add(_dataSource);
      setOverlaySourceVisible(OVERLAY_SOURCE_ID, false);
      _panel = document.createElement('div');
      _panel.id = 'osint-exiftool-panel';
      _panel.style.cssText =
        'position:fixed;top:16px;right:332px;width:300px;z-index:50;' +
        'background:rgba(10,10,12,0.92);border:1px solid #d4af37;border-radius:8px;' +
        'padding:10px 12px;color:#eeeeee;font-family:monospace;font-size:12px;line-height:1.5;' +
        'display:none;pointer-events:auto;';
      const header = document.createElement('div');
      header.style.cssText = 'cursor:pointer;';
      header.textContent = t('OSINT Photo Metadata');
      header.addEventListener('click', () => {
        if (_body)
          _body.style.display = _body.style.display === 'none' ? '' : 'none';
      });
      _body = document.createElement('div');
      _input = document.createElement('input');
      _input.type = 'file';
      _input.accept = 'image/*';
      _input.setAttribute('aria-label', t('Choose a photo'));
      _input.addEventListener('change', onFileChosen);
      _panel.append(header, _input, _body);
      document.body.append(_panel);
      // Desktop grid slot (Fix 2): the shared layout keeps every OSINT
      // panel inside the viewport at 1440px and 1920px.
      placeOsintPanel(_panel, 0);
      bindOsintPanelLayout();
      _count = 0;
      _lastUpdate = null;
      _lastError = null;
      _enabled = false;
      render();
      console.log('[Data:OsintExiftool] Initialized');
    },

    enable() {
      _enabled = true;
      if (_panel) _panel.style.display = '';
      if (_dataSource) _dataSource.show = true;
      setOverlaySourceVisible(OVERLAY_SOURCE_ID, true);
    },

    disable() {
      _request?.abort();
      _request = null;
      _enabled = false;
      if (_panel) _panel.style.display = 'none';
      if (_dataSource) _dataSource.show = false;
      setOverlaySourceVisible(OVERLAY_SOURCE_ID, false);
    },

    async update() {
      if (!_enabled || !_dataSource) return false;
      renderPin();
      // Alive means enabled with a data source — not "has results yet".
      // The panel is opened in order to GET results; returning false here
      // would make the lifecycle reject the enable (see lifecycle.js).
      return true;
    },

    destroy(viewer = _viewer) {
      _request?.abort();
      _request = null;
      _enabled = false;
      clearOverlaySource(OVERLAY_SOURCE_ID);
      setOverlaySourceVisible(OVERLAY_SOURCE_ID, false);
      if (_dataSource) {
        viewer.dataSources.remove(_dataSource, true);
        _dataSource = null;
      }
      _panel?.remove();
      _panel = null;
      _body = null;
      _input = null;
      _metadata = null;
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
