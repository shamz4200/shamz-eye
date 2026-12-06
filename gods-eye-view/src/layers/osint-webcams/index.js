import * as Cesium from 'cesium';
import { t } from '../../i18n/index.js';
import {
  clearOverlaySource,
  setOverlayEntries,
  setOverlaySourceVisible,
} from '../../overlays/worldOverlay.js';

const OVERLAY_SOURCE_ID = 'osint-webcams';

// Regions the panel serves. 'featured' is the curated EarthCam list
// (the original layer); 'london' and 'reading' are Windy Webcams API
// regions — fresh server-side calls every time, because free-tier
// image URLs expire after 10 minutes.
const REGIONS = ['featured', 'london', 'reading'];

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
  if (typeof source?.getWindyCameras !== 'function')
    throw new TypeError('Public webcams require a Windy camera source');
  let _panel = null;
  let _body = null;
  let _selector = null;
  let _cameras = null;
  let _windy = null;
  let _windyNextOffset = null; // null = no further Windy page (or none loaded)
  let _windyLoadingMore = false;
  let _region = 'featured';
  let _request = null;
  let _lastError = null;
  let _enabled = false;

  function isWindyRegion() {
    return _region === 'london' || _region === 'reading';
  }

  function regionLabel(region) {
    if (region === 'featured') return t('Featured');
    if (region === 'london') return t('London');
    return t('Reading');
  }

  function render() {
    if (!_body) return;
    let lines = `<div style="color:#e8c15a;font-weight:bold">${t('Public Webcams')}</div>`;
    lines += `<div style="color:#aaaaaa;margin-top:4px">${t('Open cameras anyone can watch — no face matching.')}</div>`;
    if (_selector) {
      const buttons = REGIONS.map(
        (region) =>
          `<button data-region="${region}" style="margin:6px 4px 0 0;padding:3px 8px;cursor:pointer;border:1px solid #d4af37;border-radius:4px;font-family:monospace;font-size:12px;` +
          (_region === region
            ? 'background:#d4af37;color:#111111;font-weight:bold;'
            : 'background:transparent;color:#e8c15a;') +
          `">${esc(regionLabel(region))}</button>`,
      ).join('');
      _selector.innerHTML = buttons;
    }
    if (isWindyRegion()) {
      lines += `<div style="color:#aaaaaa;margin-top:6px">${t('Webcams provided by windy.com')}</div>`;
      if (!_windy && !_lastError) {
        lines += `<div style="color:#888888;margin-top:6px">${t('Loading cameras…')}</div>`;
      } else if (_windy && _windy.cameras.length === 0) {
        lines += `<div style="margin-top:6px;color:#ffffff">${t('No cameras available')}</div>`;
      } else if (_windy) {
        lines += `<div style="color:#888888;margin-top:6px">${t('Showing {shown} of {total} cameras', { shown: _windy.cameras.length, total: _windy.total })}</div>`;
        for (const cam of _windy.cameras) {
          lines += `<div style="margin-top:8px;color:#ffffff">`;
          if (cam.imageUrl) {
            lines += `<img src="${esc(cam.imageUrl)}" alt="${esc(cam.title)}" loading="lazy" style="display:block;width:100%;max-height:90px;object-fit:cover;border-radius:4px;margin-bottom:4px">`;
          }
          lines += `${esc(cam.title)} <span style="color:#888888">(${esc(cam.city)})</span>`;
          if (cam.pageUrl) {
            lines += `<br><a href="${esc(cam.pageUrl)}" target="_blank" rel="noopener" style="color:#e8c15a">${t('Watch live')}</a>`;
          }
          lines += `</div>`;
        }
        // Load more: shown only while the server says another page
        // exists (nextOffset !== null). It appends the next 50 rows
        // and pins; it hides itself on the last page.
        if (_windyNextOffset !== null) {
          lines +=
            `<button data-load-more ${_windyLoadingMore ? 'disabled' : ''} style="display:block;margin:10px 0 0;padding:5px 10px;cursor:pointer;border:1px solid #d4af37;border-radius:4px;font-family:monospace;font-size:12px;background:transparent;color:#e8c15a;` +
            (_windyLoadingMore ? 'opacity:0.5;cursor:default;' : '') +
            `">${esc(t('Load more'))}</button>`;
        }
      }
    } else if (!_cameras && !_lastError) {
      lines += `<div style="color:#888888;margin-top:6px">${t('Loading cameras…')}</div>`;
    } else if (_cameras && _cameras.length === 0) {
      lines += `<div style="margin-top:6px;color:#ffffff">${t('No cameras available')}</div>`;
    } else if (_cameras) {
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
    if (isWindyRegion()) {
      if (!_windy) return;
      setOverlayEntries(
        OVERLAY_SOURCE_ID,
        _windy.cameras.map((cam) => ({
          id: `osint-webcams:windy:${_region}:${cam.id}`,
          position: Cesium.Cartesian3.fromDegrees(cam.lon, cam.lat),
          variant: 'label',
          title: cam.title,
          details: [],
          accent: '#ffd76a',
          horizonCull: true,
        })),
      );
      setOverlaySourceVisible(OVERLAY_SOURCE_ID, true);
      return;
    }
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

  async function loadFeatured() {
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

  async function loadWindy(region, { append = false } = {}) {
    if (!_enabled) return;
    // Append only makes sense with a loaded page and another page
    // to fetch; the button is disabled while one is in flight.
    if (append && (!_windy || _windyNextOffset === null || _windyLoadingMore)) {
      return;
    }
    // Windy is always a fresh call: free-tier image URLs expire after
    // 10 minutes, so a cached payload would serve dead thumbnails.
    _request?.abort();
    const request = new AbortController();
    _request = request;
    if (append) {
      _windyLoadingMore = true;
    } else {
      _lastError = null;
      _windyNextOffset = null;
    }
    render();
    try {
      const payload = await source.getWindyCameras(region, {
        signal: request.signal,
        offset: append ? _windyNextOffset : 0,
      });
      if (request.signal.aborted || _request !== request || !_enabled) return;
      if (_region !== region) return;
      if (append) {
        // Append rows and keep the accumulated list — the pins and
        // the "Showing X of Y" line both read _windy.cameras.
        // _windyNextOffset is the single source of truth for whether
        // the button shows, so it moves with the payload.
        _windy = {
          ..._windy,
          cameras: [..._windy.cameras, ...payload.cameras],
          total: payload.total,
          nextOffset: payload.nextOffset ?? null,
        };
        _windyNextOffset = payload.nextOffset ?? null;
        _windyLoadingMore = false;
      } else {
        _windy = payload;
        _windyNextOffset = payload.nextOffset ?? null;
      }
      render();
      showPins();
    } catch (e) {
      if (request.signal.aborted || _request !== request || !_enabled) return;
      if (_region !== region) return;
      console.warn('[Data:OsintWebcams] Windy load error:', e);
      _lastError = e?.message || t('Windy cameras unavailable');
      // A failed append keeps the cameras already shown and re-enables
      // the button so the user can retry; a failed fresh load shows
      // the error line only (as before).
      _windyLoadingMore = false;
      render();
    } finally {
      if (_request === request) _request = null;
    }
  }

  function loadMoreWindy() {
    if (!_enabled || !isWindyRegion() || !_windy) return;
    if (_windyNextOffset === null || _windyLoadingMore) return;
    void loadWindy(_region, { append: true });
  }

  function load() {
    if (!_enabled) return;
    if (isWindyRegion()) void loadWindy(_region);
    else void loadFeatured();
  }

  function selectRegion(region) {
    if (!REGIONS.includes(region) || region === _region) return;
    // Switching region unloads the old one: abort its request, drop
    // its pins and its data, reset the paging state, then load the
    // new region fresh.
    _request?.abort();
    _request = null;
    _windy = null;
    _windyNextOffset = null;
    _windyLoadingMore = false;
    hidePins();
    _region = region;
    _lastError = null;
    render();
    load();
  }

  const layer = {
    id: 'osint-webcams',
    name: 'Public Webcams',
    icon: '◉',
    source: 'EarthCam · Windy',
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
      _selector = document.createElement('div');
      _selector.addEventListener('click', (event) => {
        const button = event.target?.closest?.('button[data-region]');
        if (button) selectRegion(button.dataset.region);
      });
      _body = document.createElement('div');
      _body.addEventListener('click', (event) => {
        const button = event.target?.closest?.('button[data-load-more]');
        if (button) loadMoreWindy();
      });
      _panel.append(header, _selector, _body);
      document.body.append(_panel);
      _lastError = null;
      _enabled = false;
      render();
      console.log('[Data:OsintWebcams] Initialized');
    },

    enable() {
      _enabled = true;
      if (_panel) _panel.style.display = '';
      // A Windy region always reloads on open — its image tokens
      // expire after 10 minutes. Featured keeps its cached list.
      if (isWindyRegion()) void loadWindy(_region);
      else {
        void loadFeatured();
        if (_cameras) showPins();
      }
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
      _windy = null;
      _windyNextOffset = null;
      _windyLoadingMore = false;
      _region = 'featured';
      hidePins();
      _panel?.remove();
      _panel = null;
      _selector = null;
      _body = null;
      _enabled = false;
    },
  };

  return layer;
}
