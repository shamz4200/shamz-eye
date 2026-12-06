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

/** Own the OSINT domain-intelligence panel and its theHarvester job lifecycle. */
export function createOsintTheharvesterLayer({ source } = {}) {
  if (
    typeof source?.startSearch !== 'function' ||
    typeof source?.getJob !== 'function'
  )
    throw new TypeError('OSINT theHarvester requires a search source');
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

  function renderGroup(title, items) {
    if (!Array.isArray(items) || items.length === 0) return '';
    let html = `<div style="margin-top:6px;color:#ffffff">${esc(title)} (${items.length})</div>`;
    for (const item of items.slice(0, MAX_RESULTS)) {
      html += `<div style="color:#cccccc">• ${esc(item)}</div>`;
    }
    if (items.length > MAX_RESULTS) {
      html += `<div style="color:#888888">${t('Showing first {count} of {total}', { count: MAX_RESULTS, total: items.length })}</div>`;
    }
    return html;
  }

  function renderSourceNotes(sources) {
    if (!Array.isArray(sources) || sources.length === 0) return '';
    const troubled = sources.filter((s) => s && s.status !== 'completed');
    if (troubled.length === 0) return '';
    const notes = troubled
      .map((s) => {
        const reason = s.stopReason ? ` (${s.stopReason})` : '';
        return `${s.source}: ${s.status}${reason}`;
      })
      .join(', ');
    return `<div style="margin-top:6px;color:#ffb020">${esc(t('Sources with problems: {notes}', { notes }))}</div>`;
  }

  function render() {
    if (!_body) return;
    const job = _job;
    let lines = `<div style="margin-top:6px;color:#888888">${t('Passive mode only — theHarvester queries certificate-transparency sources and never probes the target.')}</div>`;
    if (!job) {
      lines += `<div style="color:#888888;margin-top:6px">${t('Enter a domain to gather its emails, hosts and IP addresses.')}</div>`;
    } else if (job.status === 'running') {
      lines += `<div style="margin-top:6px;color:#ffffff">${t('Gathering {domain}…', { domain: esc(job.domain) })}</div>`;
      lines += `<div style="color:#888888">${t('A theHarvester run takes minutes — the panel updates when it finishes.')}</div>`;
    } else if (job.status === 'done') {
      const results =
        job.results && typeof job.results === 'object' ? job.results : {};
      const emails = Array.isArray(results.emails) ? results.emails : [];
      const hosts = Array.isArray(results.hosts) ? results.hosts : [];
      const ips = Array.isArray(results.ips) ? results.ips : [];
      if (emails.length === 0 && hosts.length === 0 && ips.length === 0) {
        lines += `<div style="margin-top:6px;color:#ffffff">${t('No emails, hosts or IP addresses found for {domain}', { domain: esc(job.domain) })}</div>`;
      } else {
        lines += `<div style="margin-top:6px;color:#ffffff">${t('Found {emails} emails · {hosts} hosts · {ips} IP addresses', { emails: emails.length, hosts: hosts.length, ips: ips.length })}</div>`;
        lines += renderGroup(t('Emails'), emails);
        lines += renderGroup(t('Hosts'), hosts);
        lines += renderGroup(t('IP addresses'), ips);
      }
      if (job.partial) {
        lines += `<div style="margin-top:6px;color:#ffb020">${t('Run stopped early — partial results shown')}</div>`;
      }
      lines += renderSourceNotes(job.sources);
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
        const results =
          job.results && typeof job.results === 'object' ? job.results : {};
        _count =
          (Array.isArray(results.emails) ? results.emails.length : 0) +
          (Array.isArray(results.hosts) ? results.hosts.length : 0) +
          (Array.isArray(results.ips) ? results.ips.length : 0);
        _lastUpdate = Date.now();
        _lastError =
          job.status === 'error' ? t('Domain search unavailable') : null;
        stopPolling();
      }
      render();
    } catch (e) {
      console.warn('[Data:OsintTheharvester] Poll error:', e);
    }
  }

  async function onSearch() {
    const domain = _input?.value?.trim().toLowerCase() ?? '';
    if (!domain || !_enabled) return;
    _request?.abort();
    const request = new AbortController();
    _request = request;
    _lastError = null;
    stopPolling();
    render();
    try {
      const job = await source.startSearch(domain, {
        signal: request.signal,
      });
      if (request.signal.aborted || _request !== request || !_enabled) return;
      _job = job;
      render();
      if (job.status === 'running') {
        _pollTimer = setInterval(() => void pollJob(), POLL_MS);
      } else {
        const results =
          job.results && typeof job.results === 'object' ? job.results : {};
        _count =
          (Array.isArray(results.emails) ? results.emails.length : 0) +
          (Array.isArray(results.hosts) ? results.hosts.length : 0) +
          (Array.isArray(results.ips) ? results.ips.length : 0);
        _lastUpdate = Date.now();
      }
      console.log('[Data:OsintTheharvester] Search started');
    } catch (e) {
      if (request.signal.aborted || _request !== request || !_enabled) return;
      console.warn('[Data:OsintTheharvester] Search error:', e);
      if (e?.jobId) {
        _lastError = t('Another search is already running');
        _job = { id: e.jobId, domain, status: 'running', results: {} };
        _pollTimer = setInterval(() => void pollJob(), POLL_MS);
      } else {
        _lastError = e?.message || t('Domain search unavailable');
      }
      render();
    } finally {
      if (_request === request) _request = null;
    }
  }

  const layer = {
    id: 'osint-theharvester',
    name: 'theHarvester Domain Intelligence',
    icon: '◎',
    source: 'theHarvester · local',
    updateInterval: 60000,

    init() {
      if (_panel) throw new Error('OSINT theHarvester layer is already initialized');
      _panel = document.createElement('div');
      _panel.id = 'osint-theharvester-panel';
      _panel.style.cssText =
        'position:fixed;top:16px;right:3492px;width:300px;max-height:80vh;overflow-y:auto;z-index:50;' +
        'background:rgba(10,10,12,0.92);border:1px solid #d4af37;border-radius:8px;' +
        'padding:10px 12px;color:#eeeeee;font-family:monospace;font-size:12px;line-height:1.5;' +
        'display:none;pointer-events:auto;';
      const header = document.createElement('div');
      header.style.cssText = 'cursor:pointer;display:flex;align-items:center;';
      // This tool's brand-kit variation (gold $shamz mark, theHarvester label).
      const mark = document.createElement('img');
      mark.src = '/tool-theharvester.png';
      mark.alt = '';
      mark.style.cssText = 'width:20px;height:20px;margin-right:6px;';
      const title = document.createElement('span');
      title.textContent = t('theHarvester Domain Intelligence');
      header.append(mark, title);
      header.addEventListener('click', () => {
        if (_body)
          _body.style.display = _body.style.display === 'none' ? '' : 'none';
      });
      _input = document.createElement('input');
      _input.type = 'text';
      _input.placeholder = t('Enter a domain');
      _input.setAttribute('aria-label', t('Enter a domain'));
      _input.style.cssText =
        'width:100%;box-sizing:border-box;margin-top:6px;background:#111111;color:#eeeeee;border:1px solid #d4af37;border-radius:4px;padding:6px;font-family:monospace;font-size:12px;';
      _input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') void onSearch();
      });
      _button = document.createElement('button');
      _button.textContent = t('Run');
      _button.style.cssText =
        'margin-top:6px;background:#d4af37;color:#111111;border:none;border-radius:4px;padding:6px 12px;font-family:monospace;font-size:12px;cursor:pointer;';
      _button.addEventListener('click', () => void onSearch());
      _body = document.createElement('div');
      _panel.append(header, _input, _button, _body);
      document.body.append(_panel);
      // Desktop grid slot (Fix 2): the shared layout keeps every OSINT
      // panel inside the viewport at 1440px and 1920px.
      placeOsintPanel(_panel, 10);
      bindOsintPanelLayout();
      _count = 0;
      _lastUpdate = null;
      _lastError = null;
      _enabled = false;
      render();
      console.log('[Data:OsintTheharvester] Initialized');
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
