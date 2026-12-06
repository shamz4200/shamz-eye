import * as Cesium from 'cesium';
import { t } from '../../i18n/index.js';
import {
  clearOverlaySource,
  setOverlayEntries,
  setOverlaySourceVisible,
} from '../../overlays/worldOverlay.js';

const OVERLAY_SOURCE_ID = 'osint-webcams';

const esc = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** Own the public-webcam layer: gold pins on the globe + watch panel. */
export function createOsintWebcamsLayer({ source } = {}) {
  if (typeof source?.getCameras !== 'function')
    throw new TypeError('Public webcams require a camera source');
  let _panel = null;
  let _body = null;
  let _cameras = null;
  let _request = null;
  let _lastError = null;
  let _enabled = false;

  function render() {
    if (!_body) return;
    let lines = `<div style="color:#e8c15a;font-weight:bold">${t('Public Webcams')}</div>`;
    lines += `<div style="color:#aaaaaa;margin-top:4px">${t('Open cameras anyone can watch — no face matching.')}</div>`;
    if (!_cameras) {
      lines += `<div style="color:#888888;margin-top:6px">${t('Loading cameras…')}</div>`;
    } else if (_cameras.length === 0) {
      lines += `<div style="margin-top:6px;color:#ffffff">${t('No cameras available')}</div>`;
    } else {
      for (const cam of _cameras) {
        lines += `<div style="margin-top:6px;color:#ffffff">${esc(cam.name)} <span style="color:#888888">(${esc(cam.city)})</span><br><a href="${esc(cam.url)}" target="_blank" rel="noopener" style="color:#e8c15a">${t('Watch live')}</a></div>`;
      }
    }
    if (_lastError) {
      lines += `<div style="color:#ff8080;margin-top:6px">${esc(_lastError)}</div>`;
    }
    _body.innerHTML = lines;
  }

  function showPins() {
    if (!_cameras) return;
    setOverlayEntries(
      OVERLAY_SOURCE_ID,
      _cameras.map((cam) => ({
        id: `osint-webcams:${cam.id}`,
        position: Cesium.Cartesian3.fromDegrees(cam.lon, cam.lat),
        variant: 'label',
        title: cam.name,
        details: [],
        accent: '#ffd76a',
        horizonCull: true,
      })),
    );
    setOverlaySourceVisible(OVERLAY_SOURCE_ID, true);
  }

  function hidePins() {
    setOverlaySourceVisible(OVERLAY_SOURCE_ID, false);
    clearOverlaySource(OVERLAY_SOURCE_ID);
  }

  async function load() {
    if (_cameras || !_enabled) return;
    _request?.abort();
    const request = new AbortController();
    _request = request;
    _lastError = null;
    render();
    try {
      const payload = await source.getCameras({ signal: request.signal });
      if (request.signal.aborted || _request !== request || !_enabled) return;
      _cameras = payload.cameras;
      render();
      showPins();
    } catch (e) {
      if (request.signal.aborted || _request !== request || !_enabled) return;
      console.warn('[Data:OsintWebcams] Load error:', e);
      _lastError = e?.message || t('Cameras unavailable');
      render();
    } finally {
      if (_request === request) _request = null;
    }
  }

  const layer = {
    id: 'osint-webcams',
    name: 'Public Webcams',
    icon: '◉',
    source: 'EarthCam · local',
    updateInterval: 60000,

    init() {
      if (_panel) throw new Error('Public webcams layer is already initialized');
      _panel = document.createElement('div');
      _panel.id = 'osint-webcams-panel';
      _panel.style.cssText =
        'position:fixed;top:16px;right:1596px;width:300px;max-height:80vh;overflow-y:auto;z-index:50;' +
        'background:rgba(10,10,12,0.92);border:1px solid #d4af37;border-radius:8px;' +
        'padding:10px 12px;color:#eeeeee;font-family:monospace;font-size:12px;line-height:1.5;' +
        'display:none;pointer-events:auto;';
      const header = document.createElement('div');
      header.style.cssText = 'cursor:pointer;';
      header.textContent = t('Public Webcams');
      header.addEventListener('click', () => {
        if (_body)
          _body.style.display = _body.style.display === 'none' ? '' : 'none';
      });
      _body = document.createElement('div');
      _panel.append(header, _body);
      document.body.append(_panel);
      _lastError = null;
      _enabled = false;
      render();
      console.log('[Data:OsintWebcams] Initialized');
    },

    enable() {
      _enabled = true;
      if (_panel) _panel.style.display = '';
      void load();
      if (_cameras) showPins();
    },

    disable() {
      _request?.abort();
      _request = null;
      _enabled = false;
      hidePins();
      if (_panel) _panel.style.display = 'none';
    },

    async update() {
      if (!_enabled) return false;
      // Alive means enabled — not "cameras loaded yet". The panel is
      // opened in order to GET the cameras; returning false here would
      // make the lifecycle reject the enable (see lifecycle.js). The
      // panel renders its own "Loading…" state until load() delivers.
      return true;
    },

    destroy() {
      _request?.abort();
      _request = null;
      _cameras = null;
      hidePins();
      _panel?.remove();
      _panel = null;
      _body = null;
      _enabled = false;
    },
  };

  return layer;
}
