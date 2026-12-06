import { t } from '../../i18n/index.js';
import { bindOsintPanelLayout, placeOsintPanel } from '../osint-panel-layout.js';

const esc = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** Own the OSINT company-emails panel and its Hunter search. */
export function createOsintHunterLayer({ source } = {}) {
  if (typeof source?.searchDomain !== 'function')
    throw new TypeError('OSINT Hunter requires a domain-search source');
  let _panel = null;
  let _body = null;
  let _input = null;
  let _button = null;
  let _result = null;
  let _searching = false;
  let _request = null;
  let _count = 0;
  let _lastUpdate = null;
  let _lastError = null;
  let _enabled = false;

  function render() {
    if (!_body) return;
    let lines = `<div style="color:#e8c15a;font-weight:bold">${t('OSINT Company Emails')}</div>`;
    lines += `<div style="color:#888888;margin-top:6px">${t('Each search costs 1 credit on the free plan (50/month).')}</div>`;
    if (!_result && !_searching) {
      lines += `<div style="color:#888888;margin-top:6px">${t('Enter a company domain to find employee email addresses.')}</div>`;
    } else if (_searching) {
      lines += `<div style="margin-top:6px;color:#ffffff">${t('Searching {domain}…', { domain: esc(_result?.domain ?? '') })}</div>`;
    } else if (_result) {
      const emails = Array.isArray(_result.emails) ? _result.emails : [];
      if (emails.length === 0) {
        lines += `<div style="margin-top:6px;color:#ffffff">${t('No emails found for this domain')}</div>`;
      } else {
        lines += `<div style="margin-top:6px;color:#ffffff">${t('Found {count} emails', { count: emails.length })}</div>`;
        for (const email of emails.slice(0, 50)) {
          const name = [email.firstName, email.lastName]
            .filter(Boolean)
            .join(' ');
          lines += `<div style="color:#cccccc;margin-top:6px">• ${esc(email.value)}</div>`;
          if (name)
            lines += `<div style="color:#aaaaaa">${esc(name)}</div>`;
          if (email.position)
            lines += `<div style="color:#aaaaaa">${esc(email.position)}</div>`;
          if (typeof email.confidence === 'number')
            lines += `<div style="color:#aaaaaa">confidence ${esc(email.confidence)}%</div>`;
          for (const source of (email.sources ?? []).slice(0, 3)) {
            if (source.uri)
              lines += `<div style="color:#888888">${esc(source.uri)}</div>`;
            else if (source.domain)
              lines += `<div style="color:#888888">${esc(source.domain)}</div>`;
          }
        }
      }
      if (typeof _result.creditsRemaining === 'number') {
        lines += `<div style="color:#888888;margin-top:6px">${t('Credits remaining: {count}', { count: _result.creditsRemaining })}</div>`;
      }
      if (typeof _result.creditsUsed === 'number') {
        lines += `<div style="color:#888888">${t('Credits used: {count}', { count: _result.creditsUsed })}</div>`;
      }
    }
    if (_lastError) {
      lines += `<div style="color:#ff8080;margin-top:6px">${esc(_lastError)}</div>`;
    }
    _body.innerHTML = lines;
  }

  async function onSearch() {
    const domain = _input?.value?.trim() ?? '';
    if (!domain || !_enabled || _searching) return;
    _request?.abort();
    const request = new AbortController();
    _request = request;
    _lastError = null;
    _searching = true;
    _result = { domain };
    render();
    try {
      const result = await source.searchDomain(domain, {
        signal: request.signal,
      });
      if (request.signal.aborted || _request !== request || !_enabled) return;
      _result = result;
      _count = Array.isArray(result.emails) ? result.emails.length : 0;
      _lastUpdate = Date.now();
      render();
    } catch (e) {
      if (request.signal.aborted || _request !== request || !_enabled) return;
      console.warn('[Data:OsintHunter] Search error:', e);
      _lastError = e?.message || t('Hunter search unavailable');
      render();
    } finally {
      if (_request === request) {
        _request = null;
        _searching = false;
      }
      render();
    }
  }

  const layer = {
    id: 'osint-hunter',
    name: 'OSINT Company Emails',
    icon: '◉',
    source: 'Hunter.io · API key',
    updateInterval: 60000,

    init() {
      if (_panel) throw new Error('OSINT Hunter layer is already initialized');
      _panel = document.createElement('div');
      _panel.id = 'osint-hunter-panel';
      _panel.style.cssText =
        'position:fixed;top:16px;right:1912px;width:300px;max-height:80vh;overflow-y:auto;z-index:50;' +
        'background:rgba(10,10,12,0.92);border:1px solid #d4af37;border-radius:8px;' +
        'padding:10px 12px;color:#eeeeee;font-family:monospace;font-size:12px;line-height:1.5;' +
        'display:none;pointer-events:auto;';
      const header = document.createElement('div');
      header.style.cssText = 'cursor:pointer;';
      header.textContent = t('OSINT Company Emails');
      header.addEventListener('click', () => {
        if (_body)
          _body.style.display = _body.style.display === 'none' ? '' : 'none';
      });
      _input = document.createElement('input');
      _input.type = 'text';
      _input.placeholder = t('Enter a company domain');
      _input.setAttribute('aria-label', t('Enter a company domain'));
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
      placeOsintPanel(_panel, 5);
      bindOsintPanelLayout();
      _count = 0;
      _lastUpdate = null;
      _lastError = null;
      _enabled = false;
      render();
      console.log('[Data:OsintHunter] Initialized');
    },

    enable() {
      _enabled = true;
      if (_panel) _panel.style.display = '';
    },

    disable() {
      _request?.abort();
      _request = null;
      _searching = false;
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
      _searching = false;
      _panel?.remove();
      _panel = null;
      _body = null;
      _input = null;
      _button = null;
      _enabled = false;
    },
  };

  return layer;
}
