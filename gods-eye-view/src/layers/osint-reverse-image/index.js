import { t } from '../../i18n/index.js';
import { bindOsintPanelLayout, placeOsintPanel } from '../osint-panel-layout.js';

const esc = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const POLL_MS = 10000;
const MAX_RESULTS = 50;
const VISION_LIMIT = 1000;

// Free link-outs (no key, no cost). With an image URL they open straight
// on that image; for uploads they open the service homepage (search by
// hand). TinEye, Google Lens and Yandex Images are link-outs only — the
// TinEye API is NOT used (no free/anonymous endpoint exists).
const LINK_OUTS = [
  { name: 'TinEye', home: 'https://tineye.com/', forUrl: null },
  {
    name: 'Google Lens',
    home: 'https://lens.google.com/',
    forUrl: (imageUrl) =>
      `https://lens.google.com/uploadbyurl?url=${encodeURIComponent(imageUrl)}`,
  },
  {
    name: 'Yandex Images',
    home: 'https://yandex.com/images/',
    forUrl: (imageUrl) =>
      `https://yandex.com/images/search?rpt=imageview&url=${encodeURIComponent(imageUrl)}`,
  },
];

function domainOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/** Own the OSINT reverse-image-search panel and its Vision/SauceNAO job lifecycle. */
export function createOsintReverseImageLayer({ source } = {}) {
  if (
    typeof source?.startSearch !== 'function' ||
    typeof source?.getJob !== 'function' ||
    typeof source?.getStatus !== 'function'
  )
    throw new TypeError('OSINT reverse image search requires a search source');
  let _panel = null;
  let _header = null;
  let _chevron = null;
  let _content = null;
  let _expanded = true;
  let _body = null;
  let _fileInput = null;
  let _urlInput = null;
  let _button = null;
  let _job = null;
  let _pollTimer = null;
  let _request = null;
  let _count = 0;
  let _lastUpdate = null;
  let _lastError = null;
  let _enabled = false;
  let _status = null;
  let _statusLoaded = false;

  function stopPolling() {
    if (_pollTimer) {
      clearInterval(_pollTimer);
      _pollTimer = null;
    }
  }

  /**
   * Expand or collapse the whole panel body (file chooser, URL field, Run
   * button and results). Collapsed is a thin gold header row; expanded shows
   * the full content with nothing clipped. The header is a real button, so
   * the toggle is a 44px tap target on phones and keyboard-reachable.
   */
  function setExpanded(expanded) {
    _expanded = Boolean(expanded);
    if (_content) _content.style.display = _expanded ? '' : 'none';
    if (_chevron) _chevron.textContent = _expanded ? '▾' : '▸';
    if (_header) _header.setAttribute('aria-expanded', String(_expanded));
  }

  function remainingSearches() {
    if (!_status?.visionAvailable || !_status?.usage) return null;
    return Math.max(0, VISION_LIMIT - (_status.usage.used ?? 0));
  }

  function canRun() {
    if (!_statusLoaded) return false;
    if (_status?.visionAvailable) return remainingSearches() > 0;
    // SauceNAO-only mode runs URL inputs; uploads have no engine.
    return Boolean(_status?.saucenaoAvailable);
  }

  function canRunUpload() {
    return Boolean(_status?.visionAvailable) && remainingSearches() > 0;
  }

  function linkOutsHtml() {
    const imageUrl = _urlInput?.value?.trim() ?? '';
    const links = LINK_OUTS.map((out) => {
      const href = imageUrl && out.forUrl ? out.forUrl(imageUrl) : out.home;
      return `<a href="${esc(href)}" target="_blank" rel="noopener" style="color:#d4af37">${esc(out.name)}</a>`;
    }).join(' · ');
    return `<div style="margin-top:8px;color:#888888">${links}</div>`;
  }

  function renderStatusLines() {
    let lines = '';
    if (!_statusLoaded) {
      lines += `<div style="margin-top:6px;color:#888888">${t('Choose an image or paste an image URL')}</div>`;
      return lines;
    }
    if (!_status.visionAvailable && !_status.saucenaoAvailable) {
      lines += `<div style="margin-top:6px;color:#ffb020">${t('Live search needs a Google Vision key — free 1,000/month')}</div>`;
    } else if (!_status.visionAvailable) {
      lines += `<div style="margin-top:6px;color:#ffb020">${t('Google Vision unavailable — SauceNAO results only')}</div>`;
    } else {
      const remaining = remainingSearches();
      if (remaining === 0) {
        lines += `<div style="margin-top:6px;color:#ffb020">${t('Free monthly searches used — resets on the 1st')}</div>`;
      } else {
        lines += `<div style="margin-top:6px;color:#888888">${t('{remaining} / 1,000 free searches left this month', { remaining })}</div>`;
      }
    }
    return lines;
  }

  function renderResult(result) {
    const engine = result.engine === 'saucenao' ? 'SauceNAO' : 'Google Vision';
    let html = '<div style="margin-top:8px;border-top:1px solid #333333;padding-top:6px">';
    if (result.imageUrl && result.kind !== 'page') {
      html += `<img src="${esc(result.imageUrl)}" alt="" loading="lazy" style="width:48px;height:48px;object-fit:cover;vertical-align:top;margin-right:6px;border:1px solid #333333">`;
    }
    const target = result.pageUrl || result.imageUrl || '';
    const title = result.pageTitle || domainOf(target) || target;
    if (target) {
      html += `<a href="${esc(target)}" target="_blank" rel="noopener" style="color:#d4af37">${esc(title)}</a>`;
    }
    html += `<div style="color:#aaaaaa">${esc(domainOf(target))} · ${esc(engine)}</div>`;
    if (typeof result.similarity === 'number') {
      html += `<div style="color:#aaaaaa">${t('{similarity}% match', { similarity: result.similarity })}</div>`;
    }
    html += '</div>';
    return html;
  }

  function render() {
    if (!_body) return;
    let lines = renderStatusLines();
    const job = _job;
    if (!job) {
      if (_statusLoaded && !_status.visionAvailable && _status.saucenaoAvailable) {
        lines += `<div style="color:#888888;margin-top:6px">${t('Choose an image or paste an image URL')}</div>`;
      }
    } else if (job.status === 'running') {
      lines += `<div style="margin-top:6px;color:#ffffff">${t('Searching for this image…')}</div>`;
      if (job.inputType === 'upload' && _status?.saucenaoAvailable) {
        lines += `<div style="color:#888888">${t('SauceNAO searches image URLs only, so uploads skip it.')}</div>`;
      }
    } else if (job.status === 'done') {
      const results = Array.isArray(job.results) ? job.results : [];
      const labels = Array.isArray(job.labels) ? job.labels : [];
      if (results.length === 0) {
        lines += `<div style="margin-top:6px;color:#ffffff">${t('No matches found for this image')}</div>`;
      } else {
        lines += `<div style="margin-top:6px;color:#ffffff">${t('Found {count} matches', { count: results.length })}</div>`;
        if (labels.length > 0) {
          lines += `<div style="color:#888888">${esc(labels.join(', '))}</div>`;
        }
        for (const result of results.slice(0, MAX_RESULTS)) {
          lines += renderResult(result);
        }
        if (results.length > MAX_RESULTS) {
          lines += `<div style="color:#888888;margin-top:6px">${t('Showing first {count} of {total}', { count: MAX_RESULTS, total: results.length })}</div>`;
        }
      }
      if (job.inputType === 'upload' && _status?.saucenaoAvailable) {
        lines += `<div style="color:#888888;margin-top:6px">${t('SauceNAO searches image URLs only, so uploads skip it.')}</div>`;
      }
    } else if (job.status === 'interrupted') {
      lines += `<div style="margin-top:6px;color:#ffb020">${t('Search interrupted — start it again')}</div>`;
    }
    if (_lastError) {
      lines += `<div style="color:#ff8080;margin-top:6px">${esc(_lastError)}</div>`;
    }
    lines += linkOutsHtml();
    _body.innerHTML = lines;
    if (_fileInput) _fileInput.disabled = !_enabled || !canRunUpload();
    if (_button) _button.disabled = !_enabled || !canRun();
    if (_urlInput) _urlInput.disabled = !_enabled;
  }

  async function refreshStatus() {
    try {
      _status = await source.getStatus();
      _statusLoaded = true;
    } catch {
      _status = null;
      _statusLoaded = false;
    }
    render();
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
          job.status === 'error' ? t('Reverse image search unavailable') : null;
        stopPolling();
        void refreshStatus();
      }
      render();
    } catch (e) {
      console.warn('[Data:OsintReverseImage] Poll error:', e);
    }
  }

  async function startSearch(input) {
    if (!_enabled) return;
    _request?.abort();
    const request = new AbortController();
    _request = request;
    _lastError = null;
    stopPolling();
    render();
    try {
      const job = await source.startSearch(input, { signal: request.signal });
      if (request.signal.aborted || _request !== request || !_enabled) return;
      _job = job;
      render();
      if (job.status === 'running') {
        _pollTimer = setInterval(() => void pollJob(), POLL_MS);
      } else {
        _count = Array.isArray(job.results) ? job.results.length : 0;
        _lastUpdate = Date.now();
      }
      console.log('[Data:OsintReverseImage] Search started');
    } catch (e) {
      if (request.signal.aborted || _request !== request || !_enabled) return;
      console.warn('[Data:OsintReverseImage] Search error:', e);
      if (e?.jobId) {
        _lastError = t('Another search is already running');
        _job = { id: e.jobId, status: 'running', results: [] };
        _pollTimer = setInterval(() => void pollJob(), POLL_MS);
      } else if (e?.code === 'vision_quota_exhausted') {
        _lastError = t('Free monthly searches used — resets on the 1st');
        void refreshStatus();
      } else if (e?.code === 'vision_unavailable') {
        _lastError = t('Live search needs a Google Vision key — free 1,000/month');
        void refreshStatus();
      } else {
        _lastError = e?.message || t('Reverse image search unavailable');
      }
      render();
    } finally {
      if (_request === request) _request = null;
    }
  }

  function onSearch() {
    const imageUrl = _urlInput?.value?.trim() ?? '';
    if (!imageUrl) return;
    void startSearch({ imageUrl });
  }

  function onFile(file) {
    if (!file || !canRunUpload()) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') void startSearch({ image: reader.result });
    };
    reader.onerror = () => {
      _lastError = t('Reverse image search unavailable');
      render();
    };
    reader.readAsDataURL(file);
  }

  const layer = {
    id: 'osint-reverse-image',
    name: 'Reverse Image Search',
    icon: '◎',
    source: 'Google Vision · SauceNAO',
    updateInterval: 60000,

    init() {
      if (_panel) throw new Error('OSINT reverse image layer is already initialized');
      _panel = document.createElement('div');
      _panel.id = 'osint-reverse-image-panel';
      _panel.style.cssText =
        'position:fixed;top:16px;right:3176px;width:300px;max-height:80vh;overflow-y:auto;z-index:50;' +
        'background:rgba(10,10,12,0.92);border:1px solid #d4af37;border-radius:8px;' +
        'padding:10px 12px;color:#eeeeee;font-family:monospace;font-size:12px;line-height:1.5;' +
        'display:none;pointer-events:auto;';
      const header = document.createElement('button');
      header.type = 'button';
      header.setAttribute('aria-controls', 'osint-reverse-image-content');
      header.setAttribute('aria-expanded', 'true');
      header.style.cssText =
        'cursor:pointer;display:flex;align-items:center;width:100%;padding:0;background:none;border:none;color:inherit;font:inherit;text-align:left;';
      // No brand-kit variation exists for this tool, so the panel uses the
      // core gold $shamz mark (public/tool-reverse-image.png is a copy of
      // it, stegged with the standard payload — see the build notes).
      const mark = document.createElement('img');
      mark.src = '/tool-reverse-image.png';
      mark.alt = '';
      mark.style.cssText = 'width:20px;height:20px;margin-right:6px;';
      const title = document.createElement('span');
      title.textContent = t('Reverse Image Search');
      _chevron = document.createElement('span');
      _chevron.setAttribute('aria-hidden', 'true');
      _chevron.style.cssText = 'margin-left:auto;padding-left:8px;';
      header.append(mark, title, _chevron);
      header.addEventListener('click', () => setExpanded(!_expanded));
      _header = header;
      _fileInput = document.createElement('input');
      _fileInput.type = 'file';
      _fileInput.accept = 'image/*';
      _fileInput.setAttribute('aria-label', t('Upload an image'));
      _fileInput.style.cssText =
        'width:100%;box-sizing:border-box;margin-top:6px;background:#111111;color:#eeeeee;border:1px solid #d4af37;border-radius:4px;padding:6px;font-family:monospace;font-size:12px;';
      _fileInput.addEventListener('change', () => {
        onFile(_fileInput.files?.[0]);
        _fileInput.value = '';
      });
      _urlInput = document.createElement('input');
      _urlInput.type = 'text';
      _urlInput.placeholder = t('Paste an image URL');
      _urlInput.setAttribute('aria-label', t('Paste an image URL'));
      _urlInput.style.cssText =
        'width:100%;box-sizing:border-box;margin-top:6px;background:#111111;color:#eeeeee;border:1px solid #d4af37;border-radius:4px;padding:6px;font-family:monospace;font-size:12px;';
      _urlInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') onSearch();
      });
      _urlInput.addEventListener('input', () => render());
      _button = document.createElement('button');
      _button.textContent = t('Run');
      _button.style.cssText =
        'margin-top:6px;background:#d4af37;color:#111111;border:none;border-radius:4px;padding:6px 12px;font-family:monospace;font-size:12px;cursor:pointer;';
      _button.addEventListener('click', () => onSearch());
      _body = document.createElement('div');
      _content = document.createElement('div');
      _content.id = 'osint-reverse-image-content';
      _content.append(_fileInput, _urlInput, _button, _body);
      _panel.append(header, _content);
      // Phones start collapsed — a thin gold header row the user expands.
      // Desktop starts expanded, as before.
      const startCollapsed =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(max-width: 720px)').matches;
      setExpanded(!startCollapsed);
      _panel.addEventListener('dragover', (event) => {
        event.preventDefault();
      });
      _panel.addEventListener('drop', (event) => {
        event.preventDefault();
        onFile(event.dataTransfer?.files?.[0]);
      });
      document.body.append(_panel);
      // Desktop grid slot (Fix 2): the shared layout keeps every OSINT
      // panel inside the viewport at 1440px and 1920px.
      placeOsintPanel(_panel, 13);
      bindOsintPanelLayout();
      _count = 0;
      _lastUpdate = null;
      _lastError = null;
      _enabled = false;
      render();
      console.log('[Data:OsintReverseImage] Initialized');
    },

    enable() {
      _enabled = true;
      if (_panel) _panel.style.display = '';
      void refreshStatus();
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
      _header = null;
      _chevron = null;
      _content = null;
      _expanded = true;
      _body = null;
      _fileInput = null;
      _urlInput = null;
      _button = null;
      _job = null;
      _count = 0;
      _lastUpdate = null;
      _lastError = null;
      _status = null;
      _statusLoaded = false;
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
