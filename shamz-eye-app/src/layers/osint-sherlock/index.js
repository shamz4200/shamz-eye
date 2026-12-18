import { t } from '../../i18n/index.js';
import { bindOsintPanelLayout, placeOsintPanel } from '../osint-panel-layout.js';

const esc = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const POLL_MS = 10000;

/** Own the OSINT username-search panel and its Sherlock job lifecycle. */
export function createOsintSherlockLayer({ source } = {}) {
  if (
    typeof source?.startSearch !== 'function' ||
    typeof source?.getJob !== 'function'
  )
    throw new TypeError('OSINT Sherlock requires a search source');
  let _panel = null;
  let _body = null;
  let _input = null;
  let _button = null;
  let _job = null;
  let _pollTimer = null;
  let _request = null;
  let _count = 0;
  let _lastUpdate = null;
  let _lastError = null;
  let _enabled = false;

  function stopPolling() {
    if (_pollTimer) {
      clearInterval(_pollTimer);
      _pollTimer = null;
    }
  }

  function render() {
    if (!_body) return;
    const job = _job;
    let lines = `<div style="color:#e8c15a;font-weight:bold">${t('OSINT Username Search')}</div>`;
    if (!job) {
      lines += `<div style="color:#888888;margin-top:6px">${t('Enter a username to check it across hundreds of sites.')}</div>`;
    } else if (job.status === 'running') {
      lines += `<div style="margin-top:6px;color:#ffffff">${t('Searching {username}…', { username: esc(job.username) })}</div>`;
      lines += `<div style="color:#888888">${t('Sherlock checks hundreds of sites — this takes a few minutes.')}</div>`;
    } else if (job.status === 'done') {
      const results = Array.isArray(job.results) ? job.results : [];
      if (results.length === 0) {
        lines += `<div style="margin-top:6px;color:#ffffff">${t('No results for {username}', { username: esc(job.username) })}</div>`;
      } else {
        lines += `<div style="margin-top:6px;color:#ffffff">${t('Found on {count} sites', { count: results.length })}</div>`;
        for (const result of results.slice(0, 50)) {
          lines += `<div style="color:#cccccc">• ${esc(result.site)} — <a href="${esc(result.url)}" target="_blank" rel="noopener" style="color:#e8c15a">${esc(result.url)}</a></div>`;
        }
      }
    } else if (job.status === 'interrupted') {
      lines += `<div style="margin-top:6px;color:#ffb020">${t('Search interrupted — start it again')}</div>`;
    }
    if (_lastError) {
      lines += `<div style="color:#ff8080;margin-top:6px">${esc(_lastError)}</div>`;
    }
    _body.innerHTML = lines;
  }

  async function pollJob() {
    if (!_job || _job.status !== 'running' || !_enabled) {
      stopPolling();
      return;
    }
    try {
      const job = await source.getJob(_job.id);
      if (!_enabled || !_job || _job.id !== job.id) return;
      _job = job;
      if (job.status === 'done' || job.status === 'error') {
        _count = Array.isArray(job.results) ? job.results.length : 0;
        _lastUpdate = Date.now();
        _lastError =
          job.status === 'error'
            ? t('Username search unavailable')
            : null;
        stopPolling();
      }
      render();
    } catch (e) {
      console.warn('[Data:OsintSherlock] Poll error:', e);
    }
  }

  async function onSearch() {
    const username = _input?.value?.trim() ?? '';
    if (!username || !_enabled) return;
    _request?.abort();
    const request = new AbortController();
    _request = request;
    _lastError = null;
    stopPolling();
    render();
    try {
      const job = await source.startSearch(username, {
        signal: request.signal,
      });
      if (request.signal.aborted || _request !== request || !_enabled) return;
      _job = job;
      render();
      if (job.status === 'running') {
        _pollTimer = setInterval(() => void pollJob(), POLL_MS);
      } else {
        _count = Array.isArray(job.results) ? job.results.length : 0;
        _lastUpdate = Date.now();
      }
      console.log('[Data:OsintSherlock] Search started');
    } catch (e) {
      if (request.signal.aborted || _request !== request || !_enabled) return;
      console.warn('[Data:OsintSherlock] Search error:', e);
      if (e?.jobId) {
        _lastError = t('Another search is already running');
        _job = { id: e.jobId, username, status: 'running', results: [] };
        _pollTimer = setInterval(() => void pollJob(), POLL_MS);
      } else {
        _lastError = e?.message || t('Username search unavailable');
      }
      render();
    } finally {
      if (_request === request) _request = null;
    }
  }

  const layer = {
    id: 'osint-sherlock',
    name: 'OSINT Username Search',
    icon: '◎',
    source: 'Sherlock · local',
    updateInterval: 60000,

    init() {
      if (_panel) throw new Error('OSINT Sherlock layer is already initialized');
      _panel = document.createElement('div');
      _panel.id = 'osint-sherlock-panel';
      _panel.style.cssText =
        'position:fixed;top:16px;right:648px;width:300px;z-index:50;' +
        'background:rgba(10,10,12,0.92);border:1px solid #d4af37;border-radius:8px;' +
        'padding:10px 12px;color:#eeeeee;font-family:monospace;font-size:12px;line-height:1.5;' +
        'display:none;pointer-events:auto;';
      const header = document.createElement('div');
      header.style.cssText = 'cursor:pointer;';
      header.textContent = t('OSINT Username Search');
      header.addEventListener('click', () => {
        if (_body)
          _body.style.display = _body.style.display === 'none' ? '' : 'none';
      });
      _input = document.createElement('input');
      _input.type = 'text';
      _input.placeholder = t('Enter a username');
      _input.setAttribute('aria-label', t('Enter a username'));
      _input.style.cssText =
        'width:100%;box-sizing:border-box;margin-top:6px;background:#111111;color:#eeeeee;border:1px solid #d4af37;border-radius:4px;padding:6px;font-family:monospace;font-size:12px;';
      _input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') void onSearch();
      });
      _button = document.createElement('button');
      _button.textContent = t('Search');
      _button.style.cssText =
        'margin-top:6px;background:#d4af37;color:#111111;border:none;border-radius:4px;padding:6px 12px;font-family:monospace;font-size:12px;cursor:pointer;';
      _button.addEventListener('click', () => void onSearch());
      _body = document.createElement('div');
      _panel.append(header, _input, _button, _body);
      document.body.append(_panel);
      // Desktop grid slot (Fix 2): the shared layout keeps every OSINT
      // panel inside the viewport at 1440px and 1920px.
      placeOsintPanel(_panel, 1);
      bindOsintPanelLayout();
      _count = 0;
      _lastUpdate = null;
      _lastError = null;
      _enabled = false;
      render();
      console.log('[Data:OsintSherlock] Initialized');
    },

    enable() {
      _enabled = true;
      if (_panel) _panel.style.display = '';
      if (_job?.status === 'running' && !_pollTimer) {
        _pollTimer = setInterval(() => void pollJob(), POLL_MS);
      }
    },

    disable() {
      _request?.abort();
      _request = null;
      stopPolling();
      _enabled = false;
      if (_panel) _panel.style.display = 'none';
    },

    async update() {
      if (!_enabled) return false;
      // Alive means enabled — not "has results yet". The panel is opened
      // in order to GET results; returning false here would make the
      // lifecycle reject the enable (see lifecycle.js).
      return true;
    },

    destroy() {
      _request?.abort();
      _request = null;
      stopPolling();
      _enabled = false;
      _panel?.remove();
      _panel = null;
      _body = null;
      _input = null;
      _button = null;
      _job = null;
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
