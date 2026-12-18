import { t } from '../../i18n/index.js';
import { bindOsintPanelLayout, placeOsintPanel } from '../osint-panel-layout.js';

/**
 * Own the World Monitor link-out panel. Panel-only: there is no data
 * source and no provider — the World Monitor live feeds were never built
 * in (cancelled 2026-12-06), so the panel links out to the live dashboard
 * at worldmonitor.app and says so in one line. It makes ZERO requests.
 */
export function createWorldMonitorLayer() {
  let _panel = null;
  let _body = null;
  let _enabled = false;

  function render() {
    if (!_body) return;
    let lines = `<div style="margin-top:6px"><a href="https://worldmonitor.app/" target="_blank" rel="noopener" style="color:#e8c15a">${t('Open World Monitor')}</a></div>`;
    lines += `<div style="color:#888888;margin-top:6px">${t('The live dashboard opens at worldmonitor.app. Its live feeds are not built into Shamz Eye.')}</div>`;
    _body.innerHTML = lines;
  }

  const layer = {
    id: 'osint-worldmonitor',
    name: 'World Monitor',
    icon: '◎',
    source: 'World Monitor · link-out',
    updateInterval: 60000,

    init() {
      if (_panel) throw new Error('World Monitor layer is already initialized');
      _panel = document.createElement('div');
      _panel.id = 'osint-worldmonitor-panel';
      _panel.style.cssText =
        'position:fixed;top:16px;right:2228px;width:300px;max-height:80vh;overflow-y:auto;z-index:50;' +
        'background:rgba(10,10,12,0.92);border:1px solid #d4af37;border-radius:8px;' +
        'padding:10px 12px;color:#eeeeee;font-family:monospace;font-size:12px;line-height:1.5;' +
        'display:none;pointer-events:auto;';
      const header = document.createElement('div');
      header.style.cssText = 'cursor:pointer;display:flex;align-items:center;';
      // Core gold $shamz mark — the brand kit has no World Monitor
      // variation, so the core mark is used, never an invented one.
      const mark = document.createElement('img');
      mark.src = '/shamz-logo.png';
      mark.alt = '';
      mark.style.cssText = 'width:20px;height:20px;margin-right:6px;';
      const title = document.createElement('span');
      title.textContent = t('World Monitor');
      header.append(mark, title);
      header.addEventListener('click', () => {
        if (_body)
          _body.style.display = _body.style.display === 'none' ? '' : 'none';
      });
      _body = document.createElement('div');
      _panel.append(header, _body);
      document.body.append(_panel);
      // Desktop grid slot (Fix 2): the shared layout keeps every OSINT
      // panel inside the viewport at 1440px and 1920px.
      placeOsintPanel(_panel, 6);
      bindOsintPanelLayout();
      _enabled = false;
      render();
      console.log('[Data:WorldMonitor] Initialized');
    },

    enable() {
      _enabled = true;
      if (_panel) _panel.style.display = '';
    },

    disable() {
      _enabled = false;
      if (_panel) _panel.style.display = 'none';
    },

    async update() {
      if (!_enabled) return false;
      // Alive means enabled — not "data loaded yet". There is no data to
      // load; returning false here would make the lifecycle reject the
      // enable (see lifecycle.js).
      return true;
    },

    destroy() {
      _panel?.remove();
      _panel = null;
      _body = null;
      _enabled = false;
    },
  };

  return layer;
}
