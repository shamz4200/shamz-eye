import { t } from '../../i18n/index.js';
import { bindOsintPanelLayout, placeOsintPanel } from '../osint-panel-layout.js';

const esc = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/** Own the OSINT company-emails panel and its Hunter searches. */
export function createOsintHunterLayer({ source } = {}) {
  if (typeof source?.searchDomain !== 'function')
    throw new TypeError('OSINT Hunter requires a domain-search source');
  if (typeof source?.findPerson !== 'function')
    throw new TypeError('OSINT Hunter requires an email-finder source');
  if (typeof source?.verifyEmail !== 'function')
    throw new TypeError('OSINT Hunter requires an email-verifier source');
  let _panel = null;
  let _body = null;
  let _input = null;
  let _firstNameInput = null;
  let _lastNameInput = null;
  let _emailInput = null;
  let _button = null;
  let _modeButtons = [];
  let _mode = 'domain';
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
    if (_mode === 'finder') {
      lines += `<div style="color:#888888">${t('Finder costs 1 credit per search.')}</div>`;
    } else if (_mode === 'verifier') {
      lines += `<div style="color:#888888">${t('Verifier costs 0.5 credits per check.')}</div>`;
    }
    if (!_result && !_searching) {
      if (_mode === 'domain') {
        lines += `<div style="color:#888888;margin-top:6px">${t('Enter a company domain to find employee email addresses.')}</div>`;
      } else if (_mode === 'finder') {
        lines += `<div style="color:#888888;margin-top:6px">${t('Enter a name and company domain to find the most likely email address.')}</div>`;
      } else {
        lines += `<div style="color:#888888;margin-top:6px">${t('Enter an email address to check whether it can receive mail.')}</div>`;
      }
    } else if (_searching) {
      lines += `<div style="margin-top:6px;color:#ffffff">${t('Searching…')}</div>`;
    } else if (_result) {
      if (_result.action === 'finder') {
        if (_result.found && _result.email) {
          lines += `<div style="margin-top:6px;color:#ffffff">• ${esc(_result.email)}</div>`;
          if (typeof _result.score === 'number') {
            lines += `<div style="color:#aaaaaa">${t('Confidence {score}%', { score: _result.score })}</div>`;
          }
          if (_result.position) {
            lines += `<div style="color:#aaaaaa">${esc(_result.position)}</div>`;
          }
          if (_result.company) {
            lines += `<div style="color:#aaaaaa">${esc(_result.company)}</div>`;
          }
          for (const source of (_result.sources ?? []).slice(0, 3)) {
            if (source.uri) {
              lines += `<div style="color:#888888">${esc(source.uri)}</div>`;
            } else if (source.domain) {
              lines += `<div style="color:#888888">${esc(source.domain)}</div>`;
            }
          }
        } else {
          lines += `<div style="margin-top:6px;color:#ffffff">${t('No email found for this person')}</div>`;
        }
      } else if (_result.action === 'verifier') {
        lines += `<div style="margin-top:6px;color:#ffffff">${t('Status: {status}', { status: esc(_result.status ?? 'unknown') })}</div>`;
        if (typeof _result.score === 'number') {
          lines += `<div style="color:#aaaaaa">${t('Score {score}%', { score: _result.score })}</div>`;
        }
        const checks = _result.checks ?? {};
        if (checks.disposable) {
          lines += `<div style="color:#ffb020">${t('Disposable address')}</div>`;
        }
        if (checks.webmail) {
          lines += `<div style="color:#aaaaaa">${t('Free webmail provider')}</div>`;
        }
        if (checks.acceptAll) {
          lines += `<div style="color:#ffb020">${t('Catch-all domain — deliverability cannot be fully confirmed')}</div>`;
        }
        if (checks.mxRecords === false) {
          lines += `<div style="color:#ff8080">${t('No mail server found for this domain')}</div>`;
        }
      } else {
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

  function setMode(mode) {
    _mode = mode;
    _result = null;
    _lastError = null;
    const showDomain = mode !== 'verifier';
    const showNames = mode === 'finder';
    const showEmail = mode === 'verifier';
    if (_input) _input.style.display = showDomain ? '' : 'none';
    if (_firstNameInput) _firstNameInput.style.display = showNames ? '' : 'none';
    if (_lastNameInput) _lastNameInput.style.display = showNames ? '' : 'none';
    if (_emailInput) _emailInput.style.display = showEmail ? '' : 'none';
    if (_button) {
      _button.textContent =
        mode === 'finder'
          ? t('Find email')
          : mode === 'verifier'
            ? t('Verify')
            : t('Search');
    }
    for (const { mode: buttonMode, element } of _modeButtons) {
      if (!element) continue;
      element.style.background =
        buttonMode === mode ? '#d4af37' : '#222222';
      element.style.color = buttonMode === mode ? '#111111' : '#eeeeee';
    }
    render();
  }

  async function onSearch() {
    if (!_enabled || _searching) return;
    const domain = _input?.value?.trim() ?? '';
    const firstName = _firstNameInput?.value?.trim() ?? '';
    const lastName = _lastNameInput?.value?.trim() ?? '';
    const email = _emailInput?.value?.trim() ?? '';
    if (_mode === 'domain' && !domain) return;
    if (_mode === 'finder' && (!firstName || !lastName || !domain)) return;
    if (_mode === 'verifier' && !email) return;
    _request?.abort();
    const request = new AbortController();
    _request = request;
    _lastError = null;
    _searching = true;
    _result = { action: _mode, domain };
    render();
    try {
      let result;
      if (_mode === 'finder') {
        result = await source.findPerson(firstName, lastName, domain, {
          signal: request.signal,
        });
      } else if (_mode === 'verifier') {
        result = await source.verifyEmail(email, {
          signal: request.signal,
        });
      } else {
        result = await source.searchDomain(domain, {
          signal: request.signal,
        });
      }
      if (request.signal.aborted || _request !== request || !_enabled) return;
      _result = result;
      _count =
        result.action === 'finder'
          ? result.found
            ? 1
            : 0
          : result.action === 'verifier'
            ? 1
            : Array.isArray(result.emails)
              ? result.emails.length
              : 0;
      _lastUpdate = Date.now();
      render();
    } catch (e) {
      if (request.signal.aborted || _request !== request || !_enabled) return;
      console.warn('[Data:OsintHunter] Search error:', e);
      _lastError =
        e?.message ||
        (_mode === 'finder'
          ? t('Hunter email finder unavailable')
          : _mode === 'verifier'
            ? t('Hunter email verification unavailable')
            : t('Hunter search unavailable'));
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
      header.style.cssText = 'cursor:pointer;display:flex;align-items:center;';
      // This tool's brand-kit variation (gold $shamz mark, Hunter label).
      const mark = document.createElement('img');
      mark.src = '/tool-hunter.png';
      mark.alt = '';
      mark.style.cssText = 'width:20px;height:20px;margin-right:6px;';
      const title = document.createElement('span');
      title.textContent = t('OSINT Company Emails');
      header.append(mark, title);
      header.addEventListener('click', () => {
        if (_body)
          _body.style.display = _body.style.display === 'none' ? '' : 'none';
      });
      const modeRow = document.createElement('div');
      modeRow.style.cssText = 'display:flex;gap:6px;margin-top:6px;';
      const modeButtonStyle =
        'flex:1;background:#222222;color:#eeeeee;border:1px solid #d4af37;border-radius:4px;padding:4px 6px;font-family:monospace;font-size:12px;cursor:pointer;';
      _modeButtons = [
        { mode: 'domain', label: t('Domain') },
        { mode: 'finder', label: t('Finder') },
        { mode: 'verifier', label: t('Verify') },
      ].map(({ mode, label }) => {
        const element = document.createElement('button');
        element.textContent = label;
        element.style.cssText = modeButtonStyle;
        element.addEventListener('click', () => setMode(mode));
        modeRow.append(element);
        return { mode, element };
      });
      const inputStyle =
        'width:100%;box-sizing:border-box;margin-top:6px;background:#111111;color:#eeeeee;border:1px solid #d4af37;border-radius:4px;padding:6px;font-family:monospace;font-size:12px;';
      _input = document.createElement('input');
      _input.type = 'text';
      _input.placeholder = t('Enter a company domain');
      _input.setAttribute('aria-label', t('Enter a company domain'));
      _input.style.cssText = inputStyle;
      _input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') void onSearch();
      });
      _firstNameInput = document.createElement('input');
      _firstNameInput.type = 'text';
      _firstNameInput.placeholder = t('First name');
      _firstNameInput.setAttribute('aria-label', t('First name'));
      _firstNameInput.style.cssText = inputStyle;
      _firstNameInput.style.display = 'none';
      _firstNameInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') void onSearch();
      });
      _lastNameInput = document.createElement('input');
      _lastNameInput.type = 'text';
      _lastNameInput.placeholder = t('Last name');
      _lastNameInput.setAttribute('aria-label', t('Last name'));
      _lastNameInput.style.cssText = inputStyle;
      _lastNameInput.style.display = 'none';
      _lastNameInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') void onSearch();
      });
      _emailInput = document.createElement('input');
      _emailInput.type = 'email';
      _emailInput.placeholder = t('Enter an email address');
      _emailInput.setAttribute('aria-label', t('Enter an email address'));
      _emailInput.style.cssText = inputStyle;
      _emailInput.style.display = 'none';
      _emailInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') void onSearch();
      });
      _button = document.createElement('button');
      _button.textContent = t('Search');
      _button.style.cssText =
        'margin-top:6px;background:#d4af37;color:#111111;border:none;border-radius:4px;padding:6px 12px;font-family:monospace;font-size:12px;cursor:pointer;';
      _button.addEventListener('click', () => void onSearch());
      _body = document.createElement('div');
      _panel.append(
        header,
        modeRow,
        _input,
        _firstNameInput,
        _lastNameInput,
        _emailInput,
        _button,
        _body,
      );
      document.body.append(_panel);
      // Desktop grid slot (Fix 2): the shared layout keeps every OSINT
      // panel inside the viewport at 1440px and 1920px.
      placeOsintPanel(_panel, 5);
      bindOsintPanelLayout();
      _count = 0;
      _lastUpdate = null;
      _lastError = null;
      _enabled = false;
      setMode('domain');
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
      _firstNameInput = null;
      _lastNameInput = null;
      _emailInput = null;
      _button = null;
      _modeButtons = [];
      _enabled = false;
    },
  };

  return layer;
}
