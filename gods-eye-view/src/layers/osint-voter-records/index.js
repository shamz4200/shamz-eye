import { t } from '../../i18n/index.js';
import { bindOsintPanelLayout, placeOsintPanel } from '../osint-panel-layout.js';

/**
 * Own the voter-records link-out panel. Panel-only: there is no data
 * source, no provider, no database and no scraper — Shamz Eye stores no
 * voter data. There is no single national voter file (51 separate state
 * files); most states sell the file or restrict access, and several
 * states bar publishing voter records online, so the panel links out to
 * the free public lookups and states the legal limits in one line.
 * It makes ZERO requests itself.
 */
export function createVoterRecordsLayer() {
  let _panel = null;
  let _body = null;
  let _enabled = false;

  function render() {
    if (!_body) return;
    let lines = `<div style="margin-top:6px"><a href="https://voterrecords.com/" target="_blank" rel="noopener" style="color:#e8c15a">${t('Open VoterRecords.com')}</a></div>`;
    lines += `<div style="margin-top:6px"><a href="https://vote.gov/" target="_blank" rel="noopener" style="color:#e8c15a">${t('Open Vote.gov')}</a></div>`;
    lines += `<div style="margin-top:6px"><a href="https://vt.ncsbe.gov/RegLkup/" target="_blank" rel="noopener" style="color:#e8c15a">${t('North Carolina voter lookup')}</a></div>`;
    lines += `<div style="margin-top:6px"><a href="https://voterlookup.ohiosos.gov/voterlookup.aspx" target="_blank" rel="noopener" style="color:#e8c15a">${t('Ohio voter lookup')}</a></div>`;
    lines += `<div style="color:#888888;margin-top:6px">${t('There is no national voter file — 51 separate state files. Most states sell the file or restrict who may get it, and several states bar publishing voter records online.')}</div>`;
    lines += `<div style="color:#888888;margin-top:6px">${t('Shamz Eye stores no voter data — these links open the public lookup sites.')}</div>`;
    _body.innerHTML = lines;
  }

  const layer = {
    id: 'osint-voter-records',
    name: 'Voter Records',
    icon: '◎',
    source: 'Voter records · link-out',
    updateInterval: 60000,

    init() {
      if (_panel) throw new Error('Voter records layer is already initialized');
      _panel = document.createElement('div');
      _panel.id = 'osint-voter-records-panel';
      _panel.style.cssText =
        'position:fixed;top:16px;right:3808px;width:300px;max-height:80vh;overflow-y:auto;z-index:50;' +
        'background:rgba(10,10,12,0.92);border:1px solid #d4af37;border-radius:8px;' +
        'padding:10px 12px;color:#eeeeee;font-family:monospace;font-size:12px;line-height:1.5;' +
        'display:none;pointer-events:auto;';
      const header = document.createElement('div');
      header.style.cssText = 'cursor:pointer;display:flex;align-items:center;';
      // This tool's brand-kit variation (gold $shamz mark, voter-records label).
      const mark = document.createElement('img');
      mark.src = '/tool-voter-records.png';
      mark.alt = '';
      mark.style.cssText = 'width:20px;height:20px;margin-right:6px;';
      const title = document.createElement('span');
      title.textContent = t('Voter Records');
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
      placeOsintPanel(_panel, 11);
      bindOsintPanelLayout();
      _enabled = false;
      render();
      console.log('[Data:VoterRecords] Initialized');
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
