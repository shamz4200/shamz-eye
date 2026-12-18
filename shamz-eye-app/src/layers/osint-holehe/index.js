import { t } from '../../i18n/index.js';
import { bindOsintPanelLayout, placeOsintPanel } from '../osint-panel-layout.js';

const esc = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** Own the OSINT email-check panel and its Holehe run. */
export function createOsintHoleheLayer({ source } = {}) {
  if (typeof source?.checkEmail !== 'function')
    throw new TypeError('OSINT Holehe requires an email-check source');
  if (typeof source?.retryRateLimited !== 'function')
    throw new TypeError('OSINT Holehe requires a retry source');
  let _panel = null;
  let _body = null;
  let _input = null;
  let _button = null;
  let _retryButton = null;
  let _result = null;
  let _checking = false;
  let _retrying = false;
  let _request = null;
  let _count = 0;
  let _lastUpdate = null;
  let _lastError = null;
  let _enabled = false;

  function render() {
    if (!_body) return;
    let lines = `<div style="color:#e8c15a;font-weight:bold">${t('OSINT Email Check')}</div>`;
    if (!_result && !_checking) {
      lines += `<div style="color:#888888;margin-top:6px">${t('Enter an email address to check whether it has an account on other sites.')}</div>`;
    } else if (_checking) {
      if (_retrying) {
        lines += `<div style="margin-top:6px;color:#ffffff">${t('Retrying {count} rate-limited sites…', { count: _result?.rateLimited?.length ?? 0 })}</div>`;
      } else {
        lines += `<div style="margin-top:6px;color:#ffffff">${t('Checking {email}…', { email: esc(_result?.email ?? '') })}</div>`;
        lines += `<div style="color:#888888">${t('Holehe checks 121 sites — this takes under a minute.')}</div>`;
      }
    } else if (_result) {
      const used = Array.isArray(_result.used) ? _result.used : [];
      const rateLimited = Array.isArray(_result.rateLimited)
        ? _result.rateLimited
        : [];
      if (used.length === 0) {
        lines += `<div style="margin-top:6px;color:#ffffff">${t('Not used anywhere we could check')}</div>`;
      } else {
        lines += `<div style="margin-top:6px;color:#ffffff">${t('Used on {count} sites', { count: used.length })}</div>`;
        for (const site of used.slice(0, 50)) {
          lines += `<div style="color:#cccccc">• ${esc(site)}</div>`;
        }
      }
      if (rateLimited.length > 0) {
        lines += `<div style="color:#888888;margin-top:6px">${t('Rate-limited on {count} sites — try again later', { count: rateLimited.length })}</div>`;
      }
    }
    if (_lastError) {
      lines += `<div style="color:#ff8080;margin-top:6px">${esc(_lastError)}</div>`;
    }
    _body.innerHTML = lines;
    // Retry button only while a result has sites still rate-limited.
    if (_retryButton) {
      const showRetry =
        !_checking &&
        Array.isArray(_result?.rateLimited) &&
        _result.rateLimited.length > 0;
      _retryButton.style.display = showRetry ? '' : 'none';
    }
  }

  async function onCheck() {
    const email = _input?.value?.trim() ?? '';
    if (!email || !_enabled || _checking) return;
    _request?.abort();
    const request = new AbortController();
    _request = request;
    _lastError = null;
    _checking = true;
    _result = { email };
    render();
    try {
      const result = await source.checkEmail(email, {
        signal: request.signal,
      });
      if (request.signal.aborted || _request !== request || !_enabled) return;
      _result = result;
      _count = Array.isArray(result.used) ? result.used.length : 0;
      _lastUpdate = Date.now();
      render();
    } catch (e) {
      if (request.signal.aborted || _request !== request || !_enabled) return;
      console.warn('[Data:OsintHolehe] Check error:', e);
      _lastError = e?.message || t('Email check unavailable');
      render();
    } finally {
      if (_request === request) {
        _request = null;
        _checking = false;
      }
      render();
    }
  }

  /** Re-run only the rate-limited sites and merge the fresh verdicts. */
  async function onRetry() {
    const rateLimited = Array.isArray(_result?.rateLimited)
      ? _result.rateLimited
      : [];
    const email = _result?.email ?? '';
    if (!email || !_enabled || _checking || rateLimited.length === 0) return;
    _request?.abort();
    const request = new AbortController();
    _request = request;
    _lastError = null;
    _checking = true;
    _retrying = true;
    render();
    try {
      const fresh = await source.retryRateLimited(email, rateLimited, {
        signal: request.signal,
      });
      if (request.signal.aborted || _request !== request || !_enabled) return;
      // A retried site's old verdict is replaced by its fresh one; a
      // site may answer under a different host (gravatar.com reports
      // as en.gravatar.com), so drop by the fresh verdicts, not the
      // requested names.
      const retried = new Set([
        ...(fresh.used ?? []),
        ...(fresh.notUsed ?? []),
        ...(fresh.rateLimited ?? []),
      ]);
      const used = [...(_result.used ?? [])];
      for (const site of fresh.used ?? []) {
        if (!used.includes(site)) used.push(site);
      }
      const notUsed = (_result.notUsed ?? []).filter((site) => !retried.has(site));
      for (const site of fresh.notUsed ?? []) {
        if (!notUsed.includes(site)) notUsed.push(site);
      }
      _result = {
        ..._result,
        used,
        notUsed,
        rateLimited: [...(fresh.rateLimited ?? [])],
      };
      _count = used.length;
      _lastUpdate = Date.now();
      render();
    } catch (e) {
      if (request.signal.aborted || _request !== request || !_enabled) return;
      console.warn('[Data:OsintHolehe] Retry error:', e);
      _lastError = e?.message || t('Email check unavailable');
      render();
    } finally {
      if (_request === request) {
        _request = null;
        _checking = false;
        _retrying = false;
      }
      render();
    }
  }

  const layer = {
    id: 'osint-holehe',
    name: 'OSINT Email Check',
    icon: '◎',
    source: 'Holehe · local',
    updateInterval: 60000,

    init() {
      if (_panel) throw new Error('OSINT Holehe layer is already initialized');
      _panel = document.createElement('div');
      _panel.id = 'osint-holehe-panel';
      _panel.style.cssText =
        'position:fixed;top:16px;right:964px;width:300px;z-index:50;' +
        'background:rgba(10,10,12,0.92);border:1px solid #d4af37;border-radius:8px;' +
        'padding:10px 12px;color:#eeeeee;font-family:monospace;font-size:12px;line-height:1.5;' +
        'display:none;pointer-events:auto;';
      const header = document.createElement('div');
      header.style.cssText = 'cursor:pointer;display:flex;align-items:center;';
      // This tool's brand-kit variation (gold $shamz mark, Holehe label).
      const mark = document.createElement('img');
      mark.src = '/tool-holehe.png';
      mark.alt = '';
      mark.style.cssText = 'width:20px;height:20px;margin-right:6px;';
      const title = document.createElement('span');
      title.textContent = t('OSINT Email Check');
      header.append(mark, title);
      header.addEventListener('click', () => {
        if (_body)
          _body.style.display = _body.style.display === 'none' ? '' : 'none';
      });
      _input = document.createElement('input');
      _input.type = 'email';
      _input.placeholder = t('Enter an email address');
      _input.setAttribute('aria-label', t('Enter an email address'));
      _input.style.cssText =
        'width:100%;box-sizing:border-box;margin-top:6px;background:#111111;color:#eeeeee;border:1px solid #d4af37;border-radius:4px;padding:6px;font-family:monospace;font-size:12px;';
      _input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') void onCheck();
      });
      _button = document.createElement('button');
      _button.textContent = t('Check');
      _button.style.cssText =
        'margin-top:6px;background:#d4af37;color:#111111;border:none;border-radius:4px;padding:6px 12px;font-family:monospace;font-size:12px;cursor:pointer;';
      _button.addEventListener('click', () => void onCheck());
      _retryButton = document.createElement('button');
      _retryButton.textContent = t('Retry rate-limited sites');
      _retryButton.style.cssText =
        'margin-top:6px;margin-left:6px;background:#111111;color:#d4af37;border:1px solid #d4af37;border-radius:4px;padding:6px 12px;font-family:monospace;font-size:12px;cursor:pointer;display:none;';
      _retryButton.addEventListener('click', () => void onRetry());
      _body = document.createElement('div');
      _panel.append(header, _input, _button, _retryButton, _body);
      document.body.append(_panel);
      // Desktop grid slot (Fix 2): the shared layout keeps every OSINT
      // panel inside the viewport at 1440px and 1920px.
      placeOsintPanel(_panel, 2);
      bindOsintPanelLayout();
      _count = 0;
      _lastUpdate = null;
      _lastError = null;
      _enabled = false;
      render();
      console.log('[Data:OsintHolehe] Initialized');
    },

    enable() {
      _enabled = true;
      if (_panel) _panel.style.display = '';
    },

    disable() {
      _request?.abort();
      _request = null;
      _checking = false;
      _retrying = false;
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
      _checking = false;
      _retrying = false;
      _panel?.remove();
      _panel = null;
      _body = null;
      _input = null;
      _button = null;
      _retryButton = null;
      _enabled = false;
    },
  };

  return layer;
}
